package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func channelURLFixture(t *testing.T, strategy string, urls ...string) *model.Channel {
	t.Helper()
	channelURLs.Lock()
	previous := channelURLs.states
	channelURLs.states = make(map[int]*channelURLState)
	channelURLs.Unlock()
	t.Cleanup(func() {
		channelURLs.Lock()
		channelURLs.states = previous
		channelURLs.Unlock()
	})
	require.NotEmpty(t, urls)
	channel := &model.Channel{Id: 100, Type: 1, BaseURL: &urls[0]}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: urls[1:], BaseURLStrategy: strategy})
	return channel
}

func TestChannelURLSingleEndpointKeepsLegacyPath(t *testing.T) {
	channel := channelURLFixture(t, "", "https://single.example/v1")
	selected, err := SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, channel.GetBaseURL(), selected)
	assert.Empty(t, channelURLs.states)
}

func TestChannelURLRoundRobinAndConfigChange(t *testing.T) {
	channel := channelURLFixture(t, dto.BaseURLStrategyRoundRobin, "https://a.example", "https://b.example")
	for _, want := range []string{"https://a.example", "https://b.example", "https://a.example"} {
		selected, err := SelectChannelEndpoint(channel)
		require.NoError(t, err)
		assert.Equal(t, want, selected)
	}
	oldState := channelURLRuntime(channel)
	// A cache reload with identical config preserves the position.
	copy := *channel
	selected, err := SelectChannelEndpoint(&copy)
	require.NoError(t, err)
	assert.Equal(t, "https://b.example", selected)
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://c.example"}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	selected, err = SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, "https://a.example", selected)
	assert.NotSame(t, oldState, channelURLRuntime(channel))
	assert.Equal(t, "https://a.example", channel.GetBaseURL(), "selection must never mutate the cached channel")
}

func TestChannelURLTransportCooldownDoesNotPoisonBusinessErrors(t *testing.T) {
	channel := channelURLFixture(t, dto.BaseURLStrategyRoundRobin, "https://a.example", "https://b.example")
	state := channelURLRuntime(channel)
	ReportChannelEndpointResult(channel.Id, "https://a.example", time.Second, 403, nil)
	ReportChannelEndpointResult(channel.Id, "https://a.example", 0, 0, context.Canceled)
	for _, status := range []int{403, 429, 503} {
		ReportChannelEndpointResult(channel.Id, "https://a.example", 0, status, errors.New("websocket: bad handshake"))
	}
	assert.True(t, state.urls[0].blockedUntil.IsZero())
	ReportChannelEndpointResult(channel.Id, "https://a.example", 0, 0, errors.New("connection reset"))
	selected, err := SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, "https://b.example", selected)
	ReportChannelEndpointResult(channel.Id, "https://b.example", 0, 0, errors.New("connection refused"))
	selected, err = SelectChannelEndpoint(channel)
	require.NoError(t, err, "all failed probes still permit an ordinary attempt")
	assert.Equal(t, "https://a.example", selected)
	ReportChannelEndpointResult(channel.Id, "https://a.example", 0, 200, nil)
	assert.True(t, state.urls[0].blockedUntil.IsZero())
}

func TestChannelURLLatencyRoutingHysteresisAndBlockedResponses(t *testing.T) {
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, "https://a.example", "https://b.example")
	state := channelURLRuntime(channel)
	now := time.Now().Truncate(time.Second)
	state.urls[0].Status, state.urls[0].LatencyMS, state.urls[0].CheckedAt = "reachable", 100, now.Unix()
	state.urls[1].Status, state.urls[1].LatencyMS, state.urls[1].CheckedAt = "blocked", 1, now.Unix()
	state.advancePreference(now)
	assert.Equal(t, 0, state.preferred, "a faster WAF rejection cannot beat a reachable endpoint")
	state.urls[1].Status, state.urls[1].LatencyMS = "reachable", 70
	state.advancePreference(now)
	assert.Equal(t, 0, state.preferred)
	state.advancePreference(now)
	assert.Equal(t, 0, state.preferred, "the same observation must not count twice")
	state.urls[1].CheckedAt = now.Add(time.Minute).Unix()
	state.advancePreference(now.Add(time.Minute))
	assert.Equal(t, 1, state.preferred)
	selected, err := SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, "https://b.example", selected)
	// A stale fast sample cannot steal the route from a fresh reachable URL.
	state.urls[0].LatencyMS, state.urls[0].CheckedAt = 1, now.Add(-4*time.Minute).Unix()
	state.advancePreference(now.Add(time.Minute))
	assert.Equal(t, 1, state.preferred)
	state.preferred = 0
	state.advancePreference(now.Add(time.Minute))
	assert.Equal(t, 1, state.preferred, "fresh measurements replace a stale preferred endpoint")
}

func TestChannelURLLatencyPreferenceMatchesUsableRoute(t *testing.T) {
	a, b, c := "https://a.example", "https://b.example", "https://c.example"
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, a, b, c)
	state := channelURLRuntime(channel)
	now := time.Now()
	assert.Empty(t, state.snapshot().PreferredURL, "unmeasured fallback is not a measured preference")
	state.urls[0].Status, state.urls[0].CheckedAt = "reachable", now.Unix()
	state.urls[2].Status, state.urls[2].CheckedAt = "reachable", now.Unix()
	ReportChannelEndpointResult(channel.Id, a, 0, 0, errors.New("connection reset"))
	selected, err := SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, c, selected, "b is unmeasured, c is reachable")
	assert.Equal(t, selected, state.snapshot().PreferredURL)
	state.urls[2].CheckedAt = now.Add(-2 * channelURLStaleAfter).Unix()
	assert.Empty(t, state.snapshot().PreferredURL, "expired observations cannot establish a preference")
	state.urls[1].blockedUntil, state.urls[2].blockedUntil = now.Add(time.Minute), now.Add(time.Minute)
	selected, err = SelectChannelEndpoint(channel)
	require.NoError(t, err)
	assert.Equal(t, a, selected, "all cooling routes still allow the first to recover")
	assert.Empty(t, state.snapshot().PreferredURL, "a forced recovery attempt is not a verified route")
}

func TestChannelURLProbeDoesNotSendSecretsOrFollowRedirect(t *testing.T) {
	var followed bool
	destination := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { followed = true }))
	t.Cleanup(destination.Close)
	var sawProbe bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawProbe = true
		assert.Equal(t, http.MethodHead, r.Method)
		assert.Empty(t, r.Header.Get("Authorization"))
		assert.Empty(t, r.Header.Get("Cookie"))
		http.Redirect(w, r, destination.URL, http.StatusFound)
	}))
	t.Cleanup(upstream.Close)
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, upstream.URL, "http://unused.example")
	channel.Key = "must-not-be-sent"
	state := channelURLRuntime(channel)
	probeChannelURL(context.Background(), channelURLProbeJob{state: state, index: 0})
	assert.True(t, sawProbe)
	assert.False(t, followed)
	assert.Equal(t, "redirect", state.urls[0].Status)
	assert.Equal(t, http.StatusFound, state.urls[0].HTTPStatus)
}

func TestChannelURLProbeUsesProxyAndBoundedGetFallback(t *testing.T) {
	var methods []string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		assert.Equal(t, "http://upstream.invalid/v1", r.URL.String())
		assert.Empty(t, r.Header.Get("Authorization"))
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		assert.Equal(t, "bytes=0-0", r.Header.Get("Range"))
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("authentication required"))
	}))
	t.Cleanup(proxy.Close)
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, "http://upstream.invalid/v1", "http://other.invalid/v1")
	settings := channel.GetSetting()
	settings.Proxy = proxy.URL
	channel.SetSetting(settings)
	state := channelURLRuntime(channel)
	probeChannelURL(context.Background(), channelURLProbeJob{state: state, index: 0})
	assert.Equal(t, []string{http.MethodHead, http.MethodGet}, methods)
	assert.Equal(t, "reachable", state.urls[0].Status)
	assert.Equal(t, http.StatusUnauthorized, state.urls[0].HTTPStatus)
}

func TestChannelURLNodeStatusAndRemoteRefreshAreScoped(t *testing.T) {
	withChannelRPMRedis(t)
	previousNode := common.NodeName
	common.NodeName = "node-a"
	t.Cleanup(func() { common.NodeName = previousNode })
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	t.Cleanup(upstream.Close)
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, "https://a.example", upstream.URL)
	state := channelURLRuntime(channel)
	ctx := context.Background()
	require.NoError(t, publishChannelURLStates(ctx, []*channelURLState{state}))
	common.NodeName = "node-b"
	status, err := GetChannelURLStatus(ctx, channel, "node-a")
	require.NoError(t, err)
	assert.Equal(t, "node-a", status.Node)
	assert.Len(t, status.Nodes, 2)
	require.NoError(t, requestRemoteChannelURLProbe(ctx, state, upstream.URL, "node-a"))
	status, err = GetChannelURLStatus(ctx, channel, "node-a")
	require.NoError(t, err)
	assert.True(t, status.Pending, "a queued remote command must remain pending before the target consumes it")
	assert.Error(t, requestRemoteChannelURLProbe(ctx, state, upstream.URL, "node-a"), "manual refresh has a per-node cooldown")
	assert.Error(t, requestRemoteChannelURLProbe(ctx, state, "", "offline-node"))
	common.NodeName = "node-a"
	consumeRemoteChannelURLProbes(ctx)
	select {
	case job := <-channelURLs.jobs:
		assert.Same(t, state, job.state)
		assert.Equal(t, 1, job.index)
		probeChannelURL(ctx, job)
	default:
		t.Fatal("target node should receive exactly the saved endpoint refresh")
	}
	require.NoError(t, publishChannelURLStates(ctx, []*channelURLState{state}))
	common.NodeName = "node-b"
	status, err = GetChannelURLStatus(ctx, channel, "node-a")
	require.NoError(t, err)
	assert.False(t, status.Pending, "the matching completed refresh acknowledges the queued command")
	assert.NotEmpty(t, status.RefreshedToken)
	_, err = RefreshChannelURLs(ctx, channel, "http://arbitrary.invalid", "")
	assert.Error(t, err)
	// Deployment namespaces cannot read each other's measurements.
	t.Setenv(channelRPMNamespaceEnv, "another-deployment")
	common.NodeName = "node-b"
	_, err = GetChannelURLStatus(ctx, channel, "node-a")
	assert.Error(t, err)
}

func TestChannelURLStrategyChangeKeepsNodeMeasurementsAndQueuedProbes(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	t.Cleanup(server.Close)
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, server.URL, server.URL+"/second")
	before := channelURLRuntime(channel)
	probeChannelURL(context.Background(), channelURLProbeJob{state: before, index: 0})
	settings := channel.GetSetting()
	settings.BaseURLStrategy = dto.BaseURLStrategyRoundRobin
	channel.SetSetting(settings)
	after := channelURLRuntime(channel)
	assert.Equal(t, "reachable", after.snapshot().URLs[0].Status)
	probeChannelURL(context.Background(), channelURLProbeJob{state: before, index: 1})
	assert.Equal(t, "reachable", after.snapshot().URLs[1].Status)
	assert.Equal(t, dto.BaseURLStrategyRoundRobin, after.snapshot().Strategy)
	settings.BaseURLs = []string{server.URL + "/replacement"}
	channel.SetSetting(settings)
	assert.Equal(t, "unknown", channelURLRuntime(channel).snapshot().URLs[1].Status)
}

func TestChannelURLPeerReloadsCommittedPolicyOnNotification(t *testing.T) {
	db := setupChannelSelectTestDB(t)
	withChannelRPMRedis(t)
	channel := channelURLFixture(t, dto.BaseURLStrategyLatency, "https://one.example", "https://two.example")
	require.NoError(t, db.Create(channel).Error)
	model.CacheUpdateChannel(channel)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); listenChannelURLStrategies(ctx) }()
	t.Cleanup(func() { cancel(); <-done })
	key := channelURLRedisPrefix() + "strategy"
	require.Eventually(t, func() bool {
		subs, err := common.RDB.PubSubNumSub(ctx, key).Result()
		return err == nil && subs[key] == 1
	}, 3*time.Second, 10*time.Millisecond)
	// Simulate another process committing the setting to the shared database.
	remote := *channel
	s := remote.GetSetting()
	s.BaseURLStrategy = dto.BaseURLStrategyRoundRobin
	remote.SetSetting(s)
	require.NoError(t, db.Model(&remote).UpdateColumn("setting", *remote.Setting).Error)
	NotifyChannelURLStrategyChange(remote.Id)
	require.Eventually(t, func() bool {
		cached, err := model.CacheGetChannel(channel.Id)
		return err == nil && cached.GetSetting().BaseURLStrategy == dto.BaseURLStrategyRoundRobin
	}, 3*time.Second, 10*time.Millisecond)
	cached, err := model.CacheGetChannel(channel.Id)
	require.NoError(t, err)
	for _, want := range []string{"https://one.example", "https://two.example"} {
		url, err := SelectChannelEndpoint(cached)
		require.NoError(t, err)
		assert.Equal(t, want, url)
	}
}
