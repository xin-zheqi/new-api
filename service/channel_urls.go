package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math/rand"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

const (
	channelURLProbeInterval  = time.Minute
	channelURLProbeTimeout   = 3 * time.Second
	channelURLStaleAfter     = 3 * time.Minute
	channelURLCooldown       = 30 * time.Second
	channelURLManualCooldown = 5 * time.Second
)

// ChannelURLObservation describes an unauthenticated HTTP reachability probe,
// not a model-generation test. Latency excludes model inference time.
type ChannelURLObservation struct {
	URL          string  `json:"url"`
	LatencyMS    float64 `json:"latency_ms"`
	Status       string  `json:"status"`
	HTTPStatus   int     `json:"http_status,omitempty"`
	CheckedAt    int64   `json:"checked_at"`
	Error        string  `json:"error,omitempty"`
	pending      bool
	nextProbe    time.Time
	blockedUntil time.Time
}

type ChannelURLNode struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Current bool   `json:"current"`
	Online  bool   `json:"online"`
}

type ChannelURLStatus struct {
	Node           string                  `json:"node"`
	Strategy       string                  `json:"strategy"`
	StrategyLocked bool                    `json:"strategy_locked,omitempty"`
	PreferredURL   string                  `json:"preferred_url,omitempty"`
	LastUsedURL    string                  `json:"last_used_url,omitempty"`
	Pending        bool                    `json:"pending"`
	UpdatedAt      int64                   `json:"updated_at"`
	RefreshedToken string                  `json:"refreshed_token,omitempty"`
	URLs           []ChannelURLObservation `json:"urls"`
	Nodes          []ChannelURLNode        `json:"nodes"`
}

type channelURLState struct {
	*channelURLMeasurements
	id          int
	primary     string
	rawSetting  string
	channelType int
	fingerprint string
	settings    dto.ChannelSettings
	strategy    string
}

// Routing policy is immutable for an attempt. Observations belong to the network
// path, so a strategy-only edit retains measurements, cooldowns and queued probes.
type channelURLMeasurements struct {
	mu                  sync.Mutex
	urls                []ChannelURLObservation
	preferred           int
	challenger          int
	challengerSamples   int
	challengerCheckedAt int64
	next                uint64
	lastUsed            string
	updated             time.Time
	lastManual          time.Time
	pendingRefreshToken string
	refreshedToken      string
}

type channelURLProbeJob struct {
	state *channelURLState
	index int
}

// ChannelHasMultipleEndpoints reuses the parsed runtime configuration after
// selection, including the provider support check.
func ChannelHasMultipleEndpoints(channel *model.Channel) bool {
	return channelURLRuntime(channel) != nil
}

var channelURLs = struct {
	sync.RWMutex
	states map[int]*channelURLState
	jobs   chan channelURLProbeJob
	once   sync.Once
}{states: make(map[int]*channelURLState), jobs: make(chan channelURLProbeJob, 64)}

// SelectChannelEndpoint runs once per upstream attempt. It only reads local
// state; a request never waits for a probe, Redis, or an additional SQL query.
func SelectChannelEndpoint(channel *model.Channel) (string, error) {
	state := channelURLRuntime(channel)
	if state == nil {
		return channel.GetBaseURL(), nil
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	now := time.Now()
	if state.strategy == dto.BaseURLStrategyLatency {
		if index := state.preferredReachable(now); index >= 0 {
			state.lastUsed = state.urls[index].URL
			return state.lastUsed, nil
		}
	}
	eligible := make([]int, 0, len(state.urls))
	for index := range state.urls {
		if !now.Before(state.urls[index].blockedUntil) {
			eligible = append(eligible, index)
		}
	}
	if len(eligible) == 0 {
		// Probes are advisory. Let one ordinary attempt use the soonest-recovering
		// endpoint so existing retry and channel-error policy remains authoritative.
		soonest := 0
		for index := range state.urls {
			if state.urls[index].blockedUntil.Before(state.urls[soonest].blockedUntil) {
				soonest = index
			}
		}
		eligible = append(eligible, soonest)
	}
	selected := eligible[0]
	switch state.strategy {
	case dto.BaseURLStrategyRoundRobin:
		selected = eligible[state.next%uint64(len(eligible))]
		state.next++
	case dto.BaseURLStrategyLatency:
		for _, index := range eligible {
			if index == state.preferred {
				selected = index
				break
			}
		}
	default:
		selected = eligible[rand.Intn(len(eligible))]
	}
	state.lastUsed = state.urls[selected].URL
	return state.lastUsed, nil
}

func channelURLRuntime(channel *model.Channel) *channelURLState {
	if channel == nil {
		return nil
	}
	primary := channel.GetBaseURL()
	raw := ""
	if channel.Setting != nil {
		raw = *channel.Setting
	}
	channelURLs.RLock()
	state := channelURLs.states[channel.Id]
	channelURLs.RUnlock()
	// Cache identity is immutable. Channel refreshes with unchanged config reuse
	// counters and measurements without reparsing JSON on the relay hot path.
	if state != nil && state.primary == primary && state.rawSetting == raw && state.channelType == channel.Type {
		return state
	}
	if !strings.Contains(raw, `"base_urls"`) {
		return nil
	}
	urls := channel.GetBaseURLs()
	if len(urls) < 2 || !channel.SupportsMultipleBaseURLs() {
		return nil
	}
	settings := channel.GetSetting()
	strategy := settings.BaseURLStrategy
	if strategy == "" {
		strategy = dto.BaseURLStrategyRandom
	}
	probeSettings := settings
	probeSettings.BaseURLStrategy = ""
	encoded, err := common.Marshal(probeSettings)
	if err != nil {
		return nil
	}
	digest := sha256.Sum256([]byte(strconv.Itoa(channel.Type) + "\x00" + primary + "\x00" + string(encoded)))
	next := &channelURLState{
		id: channel.Id, primary: primary, rawSetting: raw, channelType: channel.Type,
		fingerprint: hex.EncodeToString(digest[:12]), settings: settings, strategy: strategy,
		channelURLMeasurements: &channelURLMeasurements{challenger: -1, urls: make([]ChannelURLObservation, len(urls))},
	}
	for index, address := range urls {
		next.urls[index] = ChannelURLObservation{URL: address, Status: "unknown"}
	}
	channelURLs.Lock()
	// Another request may have installed exactly this config while we parsed.
	if current := channelURLs.states[channel.Id]; current != nil && current.fingerprint == next.fingerprint {
		if current.rawSetting == raw {
			next = current
		} else {
			next.channelURLMeasurements = current.channelURLMeasurements
		}
	}
	channelURLs.states[channel.Id] = next
	channelURLs.Unlock()
	return next
}

// ReportChannelEndpointResult only cools down transport failures. Provider
// business errors, policy responses, cancellations and model latency cannot
// poison routing measurements or disable an otherwise working channel.
func ReportChannelEndpointResult(channelID int, baseURL string, _ time.Duration, statusCode int, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	channelURLs.RLock()
	state := channelURLs.states[channelID]
	channelURLs.RUnlock()
	if state == nil {
		return
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	for index := range state.urls {
		observation := &state.urls[index]
		if observation.URL != baseURL {
			continue
		}
		if err == nil || statusCode > 0 {
			observation.blockedUntil = time.Time{}
		} else {
			observation.blockedUntil = time.Now().Add(channelURLCooldown)
			observation.nextProbe = time.Time{}
		}
		return
	}
}

func (state *channelURLState) snapshot() *ChannelURLStatus {
	state.mu.Lock()
	defer state.mu.Unlock()
	status := &ChannelURLStatus{
		Node: common.GetNodeIdentity().Name, Strategy: state.strategy,
		LastUsedURL: state.lastUsed, URLs: append([]ChannelURLObservation(nil), state.urls...),
		RefreshedToken: state.refreshedToken,
		Nodes:          []ChannelURLNode{},
	}
	if !state.updated.IsZero() {
		status.UpdatedAt = state.updated.Unix()
	}
	if state.strategy == dto.BaseURLStrategyLatency {
		if index := state.preferredReachable(time.Now()); index >= 0 {
			status.PreferredURL = state.urls[index].URL
		}
	}
	for _, observation := range state.urls {
		status.Pending = status.Pending || observation.pending
	}
	return status
}

// An ordinary attempt may fall back to an unmeasured/cooling URL. Only a fresh,
// reachable measurement qualifies for the shared routing and status preference.
// The caller holds mu; reading a snapshot must never advance routing counters.
func (state *channelURLState) preferredReachable(now time.Time) int {
	current := state.urls[state.preferred]
	if current.Status == "reachable" && current.hasCurrentObservation(now) {
		return state.preferred // Respect hysteresis while the established route is healthy.
	}
	best := -1
	for i, route := range state.urls {
		if route.Status == "reachable" && route.hasCurrentObservation(now) &&
			(best < 0 || route.LatencyMS < state.urls[best].LatencyMS) {
			best = i
		}
	}
	return best
}

func (route *ChannelURLObservation) hasCurrentObservation(now time.Time) bool {
	return route.CheckedAt > 0 && !now.Before(route.blockedUntil) &&
		now.Sub(time.Unix(route.CheckedAt, 0)) <= channelURLStaleAfter
}

// advancePreference requires a meaningful improvement in two complete probe
// rounds. A fast 403/5xx never wins over a reachable HTTP endpoint.
func (state *channelURLState) advancePreference(now time.Time) {
	best := -1
	for index, observation := range state.urls {
		if !observation.hasCurrentObservation(now) {
			continue
		}
		if best < 0 || channelURLQuality(observation.Status) < channelURLQuality(state.urls[best].Status) ||
			(channelURLQuality(observation.Status) == channelURLQuality(state.urls[best].Status) && observation.LatencyMS < state.urls[best].LatencyMS) {
			best = index
		}
	}
	if best < 0 || best == state.preferred {
		state.challenger, state.challengerSamples = -1, 0
		return
	}
	current, candidate := state.urls[state.preferred], state.urls[best]
	if !current.hasCurrentObservation(now) || channelURLQuality(candidate.Status) < channelURLQuality(current.Status) {
		state.preferred = best
		state.challenger, state.challengerSamples = -1, 0
		return
	}
	if candidate.LatencyMS > current.LatencyMS*0.8 || current.LatencyMS-candidate.LatencyMS < 10 {
		state.challenger, state.challengerSamples = -1, 0
		return
	}
	if state.challenger != best {
		state.challenger, state.challengerSamples, state.challengerCheckedAt = best, 1, candidate.CheckedAt
		return
	}
	if candidate.CheckedAt <= state.challengerCheckedAt {
		return
	}
	state.challengerCheckedAt = candidate.CheckedAt
	state.challengerSamples++
	if state.challengerSamples >= 2 {
		state.preferred = best
		state.challenger, state.challengerSamples = -1, 0
	}
}

func channelURLQuality(status string) int {
	switch status {
	case "reachable":
		return 0
	case "server_error":
		return 1
	case "blocked":
		return 2
	default:
		return 3
	}
}

// GetChannelURLStatus never triggers network probes. Listing channels cannot
// accidentally fan out into upstream traffic.
func GetChannelURLStatus(ctx context.Context, channel *model.Channel, node string) (*ChannelURLStatus, error) {
	state := channelURLRuntime(channel)
	if state == nil {
		return nil, errors.New("channel does not have multiple supported endpoints")
	}
	return readChannelURLStatus(ctx, state, node)
}

func RefreshChannelURLs(ctx context.Context, channel *model.Channel, address, node string) (*ChannelURLStatus, error) {
	state := channelURLRuntime(channel)
	if state == nil {
		return nil, errors.New("channel does not have multiple supported endpoints")
	}
	if address != "" && !channel.ContainsBaseURL(address) {
		return nil, errors.New("endpoint is not configured on this channel")
	}
	if address != "" {
		var err error
		address, err = dto.NormalizeChannelBaseURL(address)
		if err != nil {
			return nil, err
		}
	}
	if node != "" && node != common.GetNodeIdentity().Name {
		if err := requestRemoteChannelURLProbe(ctx, state, address, node); err != nil {
			return nil, err
		}
	} else if err := queueChannelURLProbes(state, address, true, ""); err != nil {
		return nil, err
	}
	status, err := readChannelURLStatus(ctx, state, node)
	if err == nil {
		status.Pending = true
	}
	return status, err
}

// StartChannelURLMonitor runs on every serving node: latency and route choice
// must describe that node's own network path, including its configured proxy.
func StartChannelURLMonitor(ctx context.Context) {
	channelURLs.once.Do(func() {
		for range 4 {
			go runChannelURLProbeWorker(ctx)
		}
		if common.MemoryCacheEnabled && common.RedisEnabled && common.RDB != nil {
			go listenChannelURLStrategies(ctx)
		}
		go runChannelURLMonitor(ctx)
	})
}
