package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var realIPRateLimitTestSequence atomic.Uint32

func nextRealIPRateLimitTestIPv4() string {
	value := realIPRateLimitTestSequence.Add(1)
	return fmt.Sprintf("198.18.%d.%d", value>>8, value&0xff)
}

func performRealIPRateLimitRequest(router http.Handler, path, remoteAddr, realIP string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.RemoteAddr = remoteAddr
	request.Header.Set(common.InternalRealIPHeader, realIP)
	request.Header.Set("X-Forwarded-For", "192.0.2.200")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func TestIPRateLimitsKeepClientsBehindOneProxyIndependent(t *testing.T) {
	gin.SetMode(gin.TestMode)
	limits := []struct {
		name     string
		enabled  *bool
		count    *int
		duration *int64
		factory  func() func(*gin.Context)
	}{
		{"GW", &common.GlobalWebRateLimitEnable, &common.GlobalWebRateLimitNum, &common.GlobalWebRateLimitDuration, GlobalWebRateLimit},
		{"GA", &common.GlobalApiRateLimitEnable, &common.GlobalApiRateLimitNum, &common.GlobalApiRateLimitDuration, GlobalAPIRateLimit},
		{"CT", &common.CriticalRateLimitEnable, &common.CriticalRateLimitNum, &common.CriticalRateLimitDuration, CriticalRateLimit},
	}
	for _, limit := range limits {
		t.Run(limit.name, func(t *testing.T) {
			// These tests are sequential; restore even uninitialized (zero) defaults.
			previousEnabled, previousCount, previousDuration := *limit.enabled, *limit.count, *limit.duration
			*limit.enabled, *limit.count, *limit.duration = true, 2, 37
			t.Cleanup(func() {
				*limit.enabled, *limit.count, *limit.duration = previousEnabled, previousCount, previousDuration
			})
			for _, redisEnabled := range []bool{true, false} {
				t.Run(strconv.FormatBool(redisEnabled), func(t *testing.T) {
					store, _ := useRateLimitMiniRedis(t)
					common.RedisEnabled = redisEnabled
					router := gin.New()
					require.NoError(t, router.SetTrustedProxies(nil))
					router.GET("/limited", limit.factory(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
					clientA := nextRealIPRateLimitTestIPv4()
					clientB := fmt.Sprintf("2001:db8::%x", realIPRateLimitTestSequence.Add(1))
					directPeer := nextRealIPRateLimitTestIPv4()
					for _, request := range []struct {
						peer, header string
						status       int
					}{
						{"172.18.0.1:1234", clientA, http.StatusNoContent},
						{"172.18.0.1:1234", clientA, http.StatusNoContent},
						{"172.18.0.1:1234", clientB, http.StatusNoContent},
						{"172.19.0.1:5678", clientA, http.StatusTooManyRequests},
						{"172.18.0.1:1234", clientB, http.StatusNoContent},
						{"172.18.0.1:1234", clientB, http.StatusTooManyRequests},
						{directPeer + ":1234", "", http.StatusNoContent},
						{directPeer + ":1234", "not-an-ip", http.StatusNoContent},
						{directPeer + ":1234", "203.0.113.7, 203.0.113.8", http.StatusTooManyRequests},
					} {
						response := performRealIPRateLimitRequest(router, "/limited", request.peer, request.header)
						assert.Equal(t, request.status, response.Code, "peer=%s header=%q", request.peer, request.header)
					}
					if redisEnabled {
						for _, client := range []string{clientA, clientB, directPeer} {
							count, err := store.Get(redisIPRateLimitKey(limit.name, client))
							require.NoError(t, err)
							assert.Equal(t, "3", count)
						}
						assert.False(t, store.Exists(redisIPRateLimitKey(limit.name, "172.18.0.1")))
					}
				})
			}
		})
	}
}

func TestEmailVerificationRealIPSurvivesRedisFallback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, mode := range []string{"redis", "memory", "redis unavailable"} {
		t.Run(mode, func(t *testing.T) {
			_, client := useRateLimitMiniRedis(t)
			common.RedisEnabled = mode != "memory"
			if mode == "redis unavailable" {
				require.NoError(t, client.Close())
			}
			router := gin.New()
			require.NoError(t, router.SetTrustedProxies(nil))
			router.GET("/verify", EmailVerificationRateLimit(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
			clientA := nextRealIPRateLimitTestIPv4()
			clientB := nextRealIPRateLimitTestIPv4()
			for _, request := range []struct {
				ip     string
				status int
			}{
				{clientA, http.StatusNoContent}, {clientA, http.StatusNoContent},
				{clientB, http.StatusNoContent}, {clientA, http.StatusTooManyRequests},
				{clientB, http.StatusNoContent}, {clientB, http.StatusTooManyRequests},
			} {
				response := performRealIPRateLimitRequest(router, "/verify", "172.18.0.1:1234", request.ip)
				assert.Equal(t, request.status, response.Code, "client=%s", request.ip)
			}
		})
	}
}
