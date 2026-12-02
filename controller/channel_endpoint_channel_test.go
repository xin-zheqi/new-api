package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelTestUsesSelectedEndpointAndObservesTransportFailure(t *testing.T) {
	database := setupModelListControllerTestDB(t)
	service.InitHttpClient()
	previousModelRatio := ratio_setting.ModelRatio2JSONString()
	previousConsumeLog := common.LogConsumeEnabled
	common.LogConsumeEnabled = false
	t.Cleanup(func() {
		common.LogConsumeEnabled = previousConsumeLog
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousModelRatio))
	})
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o-mini":0.075}`))
	user := model.User{Id: 920108, Username: "endpoint-channel-test", Password: "fixture", Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, database.Create(&user).Error)
	requests := make(chan string, 4)
	servers := make([]*httptest.Server, 0, 2)
	for _, name := range []string{"primary", "secondary"} {
		server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			requests <- name
			writer.Header().Set("Content-Type", "application/json")
			_, _ = writer.Write([]byte(`{"id":"test","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":1,"total_tokens":13}}`))
		}))
		t.Cleanup(server.Close)
		servers = append(servers, server)
	}
	channel := &model.Channel{Id: 920108, Type: constant.ChannelTypeOpenAI, BaseURL: common.GetPointer(servers[0].URL), Key: "fixture", Models: "gpt-4o-mini", Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{servers[1].URL}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	for index, want := range []string{"primary", "secondary"} {
		result := testChannel(context.Background(), channel, user.Id, "gpt-4o-mini", string(constant.EndpointTypeOpenAI), false)
		require.NoError(t, result.localErr)
		require.Nil(t, result.newAPIError)
		assert.Equal(t, servers[index].URL, common.GetContextKeyString(result.context, constant.ContextKeyChannelBaseUrl))
		select {
		case got := <-requests:
			assert.Equal(t, want, got)
		default:
			t.Fatal("selected endpoint did not receive the channel test")
		}
	}

	// The next round-robin test reaches the closed primary. Its failure cools
	// only that entry point, allowing a later test to reach the same account.
	servers[0].Close()
	failed := testChannel(context.Background(), channel, user.Id, "gpt-4o-mini", string(constant.EndpointTypeOpenAI), false)
	require.Error(t, failed.localErr)
	require.True(t, service.IsChannelEndpointTransportFailure(failed.context, failed.newAPIError))
	recovered := testChannel(context.Background(), channel, user.Id, "gpt-4o-mini", string(constant.EndpointTypeOpenAI), false)
	require.NoError(t, recovered.localErr)
	assert.Equal(t, servers[1].URL, common.GetContextKeyString(recovered.context, constant.ContextKeyChannelBaseUrl))
	assert.Equal(t, servers[0].URL, channel.GetBaseURL(), "test selection must never mutate shared channel configuration")
}
