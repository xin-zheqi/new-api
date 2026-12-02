package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestInitialRelayAttemptUsesDistributedEndpointWithoutLookup(t *testing.T) {
	// Selection must reuse the already-distributed snapshot even when the SQL
	// connection is unavailable. Both actual transports below remain local.
	previousDatabase := model.DB
	model.DB = nil
	t.Cleanup(func() { model.DB = previousDatabase })
	requests := make(chan string, 3)
	servers := make([]*httptest.Server, 0, 2)
	for _, name := range []string{"primary", "secondary"} {
		server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			requests <- name
			writer.WriteHeader(http.StatusOK)
		}))
		t.Cleanup(server.Close)
		servers = append(servers, server)
	}
	channel := &model.Channel{Id: 920109, Type: constant.ChannelTypeOpenAI, Name: "initial-endpoint", BaseURL: common.GetPointer(servers[0].URL), Key: "fixture", Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{servers[1].URL}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	for index, want := range []string{"primary", "secondary", "primary"} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
		info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "model"}, nil)
		require.NoError(t, err)
		require.Nil(t, info.ChannelMeta, "fixture must exercise the initial controller branch before the adaptor initializes metadata")
		selected, apiErr := getChannel(c, info, &service.RetryParam{Ctx: c})
		require.Nil(t, apiErr)
		assert.Same(t, channel, selected)
		info.InitChannelMeta(c)
		info.UpstreamHTTPClient = servers[0].Client()
		adaptor := relay.GetAdaptor(constant.APITypeOpenAI)
		adaptor.Init(info)
		response, err := relaychannel.DoApiRequest(adaptor, c, info, strings.NewReader(`{}`))
		require.NoError(t, err)
		require.NoError(t, response.Body.Close())
		assert.Equal(t, servers[index%2].URL, info.ChannelBaseUrl)
		assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL))
		select {
		case got := <-requests:
			assert.Equal(t, want, got, "each new request must advance round-robin exactly once, including its first attempt")
		default:
			t.Fatal("selected endpoint did not receive the initial relay attempt")
		}
	}
}

func TestInitialRelayAttemptPreservesSingleURLDefaults(t *testing.T) {
	for _, primary := range []*string{nil, common.GetPointer(""), common.GetPointer("https://single.example/path/")} {
		channel := &model.Channel{Id: 920110, Type: constant.ChannelTypeOpenAI, BaseURL: primary, Key: "fixture"}
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
		before := common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
		info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAI, &dto.GeneralOpenAIRequest{Model: "model"}, nil)
		require.NoError(t, err)
		_, apiErr := getChannel(c, info, &service.RetryParam{Ctx: c})
		require.Nil(t, apiErr)
		assert.Equal(t, before, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
		assert.Equal(t, channel.GetBaseURL(), before)
		assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL))
	}
}
