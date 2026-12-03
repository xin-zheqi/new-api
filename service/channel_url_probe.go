package service

import (
	"context"
	"errors"
	"io"
	"math/rand"
	"net"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

func queueChannelURLProbes(state *channelURLState, address string, manual bool, refreshToken string) error {
	state.mu.Lock()
	defer state.mu.Unlock()
	now := time.Now()
	if manual && now.Sub(state.lastManual) < channelURLManualCooldown {
		return errors.New("endpoint refresh is already queued; wait a few seconds")
	}
	queued := false
	matchedPending := false
	for index := range state.urls {
		observation := &state.urls[index]
		if address != "" && observation.URL != address {
			continue
		}
		if observation.pending {
			matchedPending = true
			continue
		}
		if !manual && now.Before(observation.nextProbe) {
			continue
		}
		select {
		case channelURLs.jobs <- channelURLProbeJob{state: state, index: index}:
			observation.pending = true
			queued = true
		default:
			// Keep nextProbe unchanged so a full queue is retried on the next
			// scheduler tick; neither requests nor administrators create goroutines.
		}
	}
	if manual {
		if !queued && !matchedPending {
			return errors.New("endpoint refresh is busy; retry shortly")
		}
		state.lastManual = now
		if refreshToken != "" {
			state.pendingRefreshToken = refreshToken
		}
	}
	return nil
}

func runChannelURLProbeWorker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case job := <-channelURLs.jobs:
			probeChannelURL(ctx, job)
		}
	}
}

func probeChannelURL(ctx context.Context, job channelURLProbeJob) {
	state := job.state
	channelURLs.RLock()
	live := channelURLs.states[state.id]
	current := live != nil && live.channelURLMeasurements == state.channelURLMeasurements
	channelURLs.RUnlock()
	if !current {
		return // A config change/deletion invalidates already queued work.
	}
	ctx, cancel := context.WithTimeout(ctx, channelURLProbeTimeout)
	defer cancel()
	client, err := GetHttpClientWithProxySettings(state.settings.Proxy, state.settings)
	state.mu.Lock()
	address := state.urls[job.index].URL
	state.mu.Unlock()
	result := ChannelURLObservation{URL: address, Status: "unreachable"}
	started := time.Now()
	if err == nil {
		// Never mutate the cached relay client, follow redirects, or attach any
		// channel credentials. Private/VPN destinations are allowed just as for
		// the administrator-configured channel's normal upstream transport.
		probeClient := *client
		probeClient.Timeout = channelURLProbeTimeout
		probeClient.Jar = nil
		probeClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		var response *http.Response
		request, requestErr := http.NewRequestWithContext(ctx, http.MethodHead, result.URL, nil)
		err = requestErr
		if err == nil {
			response, err = probeClient.Do(request)
		}
		if response != nil {
			result.HTTPStatus = response.StatusCode
			_ = response.Body.Close()
		}
		if err == nil && result.HTTPStatus == http.StatusMethodNotAllowed {
			request, err = http.NewRequestWithContext(ctx, http.MethodGet, result.URL, nil)
			if err == nil {
				request.Header.Set("Range", "bytes=0-0")
				response, err = probeClient.Do(request)
			}
			if response != nil {
				result.HTTPStatus = response.StatusCode
				// Bound even a server that ignores Range. Nothing is written to disk.
				_, _ = io.CopyN(io.Discard, response.Body, 1024)
				_ = response.Body.Close()
			}
		}
	}
	finished := time.Now()
	result.CheckedAt = finished.Unix()
	result.LatencyMS = float64(finished.Sub(started).Microseconds()) / 1000
	if err != nil {
		// URL/transport errors can contain proxy credentials. Expose categories,
		// never err.Error(), in snapshots or administrator responses.
		result.Error = "connection_failed"
		var dnsError *net.DNSError
		var networkError net.Error
		switch {
		case errors.As(err, &dnsError):
			result.Error = "dns_failed"
		case errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout()):
			result.Error = "timeout"
		}
	} else {
		switch {
		case result.HTTPStatus == http.StatusForbidden || result.HTTPStatus == http.StatusTooManyRequests:
			result.Status = "blocked"
		case result.HTTPStatus >= 500:
			result.Status = "server_error"
		case result.HTTPStatus >= 300 && result.HTTPStatus < 400:
			result.Status = "redirect"
		default:
			result.Status = "reachable"
		}
	}
	state.mu.Lock()
	previous := state.urls[job.index]
	if err == nil && previous.CheckedAt > 0 && previous.Status == result.Status && previous.LatencyMS > 0 {
		result.LatencyMS = previous.LatencyMS*0.7 + result.LatencyMS*0.3
	}
	result.nextProbe = finished.Add(channelURLProbeInterval + time.Duration(rand.Intn(10000))*time.Millisecond)
	if err != nil {
		result.blockedUntil = finished.Add(channelURLCooldown)
	}
	state.urls[job.index] = result
	state.updated = finished
	// Count hysteresis once after a complete round, not once per endpoint.
	complete := true
	pending := false
	for _, observation := range state.urls {
		pending = pending || observation.pending
		if observation.pending || observation.CheckedAt == 0 {
			complete = false
		}
	}
	if !pending && state.pendingRefreshToken != "" {
		state.refreshedToken = state.pendingRefreshToken
		state.pendingRefreshToken = ""
	}
	if complete {
		state.advancePreference(finished)
	}
	state.mu.Unlock()
}

func runChannelURLMonitor(ctx context.Context) {
	var nextConfig, nextPublish, nextWarning time.Time
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		now := time.Now()
		if !now.Before(nextConfig) {
			if err := syncChannelURLConfigs(); err != nil && !now.Before(nextWarning) {
				common.SysError("channel endpoint monitor: configuration refresh failed")
				nextWarning = now.Add(time.Minute)
			}
			nextConfig = now.Add(time.Minute)
		}
		channelURLs.RLock()
		states := make([]*channelURLState, 0, len(channelURLs.states))
		for _, state := range channelURLs.states {
			states = append(states, state)
		}
		channelURLs.RUnlock()
		for _, state := range states {
			_ = queueChannelURLProbes(state, "", false, "")
		}
		if common.RedisEnabled && common.RDB != nil && len(states) > 0 {
			consumeRemoteChannelURLProbes(ctx)
			if !now.Before(nextPublish) {
				if err := publishChannelURLStates(ctx, states); err != nil && !now.Before(nextWarning) {
					common.SysError("channel endpoint monitor: node status publication failed")
					nextWarning = now.Add(time.Minute)
				}
				nextPublish = now.Add(10 * time.Second)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func syncChannelURLConfigs() error {
	seen := make(map[int]bool)
	if common.MemoryCacheEnabled {
		for _, channel := range model.CachedMultiURLChannels() {
			if state := channelURLRuntime(channel); state != nil {
				seen[channel.Id] = true
			}
		}
	} else {
		for afterID := 0; ; {
			channels, err := model.LoadMultiURLChannels(afterID, 200)
			if err != nil {
				return err // A failed SQL refresh must not discard working routes.
			}
			for _, channel := range channels {
				if state := channelURLRuntime(channel); state != nil {
					seen[channel.Id] = true
				}
				afterID = channel.Id
			}
			if len(channels) < 200 {
				break
			}
		}
	}
	channelURLs.Lock()
	defer channelURLs.Unlock()
	for id := range channelURLs.states {
		if !seen[id] {
			delete(channelURLs.states, id)
		}
	}
	return nil
}
