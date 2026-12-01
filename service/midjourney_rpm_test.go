package service

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMidjourneyRPMAdmissionRejectsBeforeTransportAndRecovers(t *testing.T) {
	redisServer := withChannelRPMRedis(t)
	start := time.Unix(1_700_000_000, 0)
	redisServer.SetTime(start)
	var sends atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		sends.Add(1)
		_, _ = w.Write([]byte(`{"code":1,"result":"task"}`))
	}))
	defer upstream.Close()
	previousClient := httpClient
	httpClient = upstream.Client()
	t.Cleanup(func() { httpClient = previousClient })

	for index := range 3 {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/imagine", strings.NewReader(`{"prompt":"test"}`))
		c.Set("channel_id", 801)
		c.Set("auto_ban", true)
		RequestPolicy(c).BeginAttempt(&model.Channel{Id: 801}, "default")
		if index == 2 {
			redisServer.SetTime(start.Add(time.Minute))
		}
		response, body, err := DoMidjourneyHttpRequest(c, time.Second, upstream.URL, 1)
		if index != 1 {
			require.NoError(t, err)
			assert.Equal(t, http.StatusOK, response.StatusCode)
			assert.Equal(t, "task", response.Response.Result)
			continue
		}
		var admissionErr *types.NewAPIError
		require.ErrorAs(t, err, &admissionErr)
		assert.True(t, IsChannelRPMExceeded(admissionErr))
		assert.Equal(t, http.StatusTooManyRequests, response.StatusCode)
		assert.Empty(t, body)
		assert.Equal(t, int32(1), sends.Load())
		assert.False(t, c.Writer.Written())
		assert.False(t, RecordMidjourneyPolicyResponse(c, response, err))
		events := RequestPolicy(c).Events()
		require.Len(t, events, 3)
		assert.Equal(t, "routing", events[1].ErrorSource)
		assert.Equal(t, "channel_rpm_exhausted", events[1].Decision.Reason)
		assert.Equal(t, "unchanged", events[2].Health)
	}
	assert.Equal(t, int32(2), sends.Load())
}

func TestMidjourneyRPMDisabledSkipsRedisAndLimiterFailureIsLocal(t *testing.T) {
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB, common.RedisEnabled = nil, false
	t.Cleanup(func() { common.RDB, common.RedisEnabled = previousClient, previousEnabled })
	var sends atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		sends.Add(1)
		_, _ = w.Write([]byte(`{"code":1,"result":"task"}`))
	}))
	defer upstream.Close()
	previousHTTPClient := httpClient
	httpClient = upstream.Client()
	t.Cleanup(func() { httpClient = previousHTTPClient })

	for _, limit := range []int{0, 1} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/imagine", strings.NewReader(`{"prompt":"test"}`))
		c.Set("channel_id", 802)
		RequestPolicy(c).BeginAttempt(&model.Channel{Id: 802}, "default")
		response, _, err := DoMidjourneyHttpRequest(c, time.Second, upstream.URL, limit)
		if limit == 0 {
			require.NoError(t, err)
			assert.Equal(t, http.StatusOK, response.StatusCode)
			continue
		}
		var admissionErr *types.NewAPIError
		require.ErrorAs(t, err, &admissionErr)
		assert.True(t, IsChannelRPMUnavailable(admissionErr))
		assert.Equal(t, http.StatusServiceUnavailable, response.StatusCode)
		assert.False(t, RecordMidjourneyPolicyResponse(c, response, err))
		events := RequestPolicy(c).Events()
		require.Len(t, events, 3)
		assert.Equal(t, "routing", events[1].ErrorSource)
		assert.Equal(t, "rpm_limiter_unavailable", events[2].Decision.Reason)
		assert.Equal(t, "unchanged", events[2].Health)
	}
	assert.Equal(t, int32(1), sends.Load())
}
