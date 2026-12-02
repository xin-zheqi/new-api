package relay

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	appdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestResponsesWebSocketKeepsSelectedEndpointUntilRemoved(t *testing.T) {
	database := setupRelayChannelDB(t)
	primary, secondary := "https://primary.example", "https://secondary.example"
	channel := &model.Channel{Name: "multi-url", Key: "test-key", Status: common.ChannelStatusEnabled, Type: constant.ChannelTypeOpenAI, BaseURL: &primary}
	channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true, BaseURLs: []string{secondary}, BaseURLStrategy: dto.BaseURLStrategyLatency})
	require.NoError(t, database.Create(channel).Error)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
	service.GetChannelConstraints(c).AddPin(appdto.ChannelPin{ChannelId: channel.Id, Source: appdto.PinSourceToken, Rank: appdto.PinRankToken, RetryMode: appdto.PinRetrySingleAttempt})
	session := &responsesWSSession{
		lockedChannelID: channel.Id, lockedModel: "model", lockedKey: "test-key",
		lockedContext: map[constant.ContextKey]any{
			constant.ContextKeyChannelBaseUrl:        secondary,
			constant.ContextKeyChannelMultiURL:       true,
			constant.ContextKeyChannelHeaderOverride: channel.GetHeaderOverride(),
		},
	}

	require.Nil(t, session.restoreConnectionContext(c, "model"))
	assert.Equal(t, secondary, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
	assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL))

	// Changing preference must not move an established physical connection.
	channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true, BaseURLs: []string{secondary}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	require.NoError(t, database.Model(channel).Update("setting", channel.Setting).Error)
	require.Nil(t, session.restoreConnectionContext(c, "model"))
	assert.Equal(t, secondary, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))

	channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true})
	require.NoError(t, database.Model(channel).Update("setting", channel.Setting).Error)
	apiErr := session.restoreConnectionContext(c, "model")
	require.NotNil(t, apiErr)
	assert.Equal(t, http.StatusForbidden, apiErr.StatusCode)
	assert.ErrorContains(t, apiErr, "reconnect required")
}
