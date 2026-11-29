package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLogStatisticsHTTPUsesAuthorizedUserAndCompleteFilters(t *testing.T) {
	_, logDB, server := setupWorkspaceActivityHTTPTest(t, 7)
	now := common.GetTimestamp()
	total := int64(75)
	for _, entry := range []model.Log{
		{UserId: 7, Username: "own%user", Type: model.LogTypeConsume, CreatedAt: now, Quota: 100, PromptTokens: 5, CompletionTokens: 5, TotalTokens: &total, TokenName: "research", ModelName: "claude-4", ChannelId: 2, Group: "lab", RequestId: "owned-request", UpstreamRequestId: "up-owned"},
		{UserId: 8, Username: "ownXuser", Type: model.LogTypeConsume, CreatedAt: now, Quota: 900, PromptTokens: 900, TokenName: "research", ModelName: "claude-4", ChannelId: 2, Group: "lab", RequestId: "other-request", UpstreamRequestId: "up-other"},
		{UserId: 7, Username: "own%user", Type: model.LogTypeConsume, CreatedAt: now, Quota: 200, PromptTokens: 20, TokenName: "other-token", ModelName: "gpt-5", ChannelId: 3, Group: "other", RequestId: "second-request", UpstreamRequestId: "up-second"},
		{UserId: 7, Username: "own%user", Type: model.LogTypeError, CreatedAt: now, Quota: 999, PromptTokens: 999, RequestId: "owned-request"},
	} {
		if entry.TotalTokens == nil {
			total := int64(entry.PromptTokens + entry.CompletionTokens)
			entry.TotalTokens = &total
		}
		require.NoError(t, logDB.Create(&entry).Error)
	}
	server.GET("/api/log/self/stat", func(c *gin.Context) {
		c.Set("id", 7)
		c.Set("username", "own%user")
		c.Next()
	}, GetLogsSelfStat)
	server.GET("/api/log/stat", GetLogsStat)
	base := "?start_timestamp=" + strconv.FormatInt(now-1, 10) + "&end_timestamp=" + strconv.FormatInt(now, 10)
	for _, test := range []struct {
		name string
		path string
		want model.Stat
	}{
		{name: "self_ignores_foreign_identity_and_admin_channel", path: "/api/log/self/stat" + base + "&user_id=8&username=another-user&channel=99", want: model.Stat{Quota: 300, Count: 2, Token: 95, Rpm: 2, Tpm: 95}},
		{name: "self_request_filter", path: "/api/log/self/stat" + base + "&request_id=owned-request", want: model.Stat{Quota: 100, Count: 1, Token: 75, Rpm: 1, Tpm: 75}},
		{name: "self_upstream_filter", path: "/api/log/self/stat" + base + "&upstream_request_id=up-other"},
		{name: "admin_all_filters", path: "/api/log/stat" + base + "&username=own%25user&token_name=research&model_name=claude-%25&channel=2&group=lab&request_id=owned-request&upstream_request_id=up-owned", want: model.Stat{Quota: 100, Count: 1, Token: 75, Rpm: 1, Tpm: 75}},
		{name: "admin_foreign_request", path: "/api/log/stat" + base + "&request_id=other-request", want: model.Stat{Quota: 900, Count: 1, Token: 900, Rpm: 1, Tpm: 900}},
		{name: "non_consumption_filter", path: "/api/log/stat" + base + "&type=5"},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, test.path, nil))
			require.Equal(t, http.StatusOK, response.Code)
			var output struct {
				Success bool
				Data    model.Stat
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			require.True(t, output.Success, response.Body.String())
			assert.Equal(t, test.want, output.Data)
			var raw map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &raw))
			data, ok := raw["data"].(map[string]any)
			require.True(t, ok)
			assert.Len(t, data, 7, "statistics include total and normalization availability fields")
		})
	}
}
