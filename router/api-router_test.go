package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpstreamRiskDownloadRoutesSkipResponseCompression(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := gin.New()
	SetApiRouter(server)
	for _, test := range []struct {
		path         string
		wantEncoding string
	}{
		{"/api/upstream-risk/export?username=alice", ""},
		{"/api/upstream-risk/42/download", ""},
		{"/api/upstream-risk", "gzip"},
	} {
		t.Run(test.path, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			request.Header.Set("Accept-Encoding", "gzip")
			response := httptest.NewRecorder()
			server.ServeHTTP(response, request)
			assert.Equal(t, http.StatusUnauthorized, response.Code)
			assert.Equal(t, test.wantEncoding, response.Header().Get("Content-Encoding"))
		})
	}
}

func TestSetApiRouterRegistersLotteryRoutesWithoutConflict(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	server := gin.New()

	require.NotPanics(t, func() {
		SetApiRouter(server)
	})
}

func TestSetApiRouterRegistersSubscriptionBalancePayment(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := gin.New()
	require.NotPanics(t, func() { SetApiRouter(server) })

	routes := make(map[string]struct{}, len(server.Routes()))
	for _, route := range server.Routes() {
		routes[route.Method+" "+route.Path] = struct{}{}
	}
	require.Contains(t, routes, http.MethodPost+" /api/subscription/balance/pay")
}
