package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newEndpointTransportServer(t *testing.T, name string, requests chan<- string) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if websocket.IsWebSocketUpgrade(r) {
			upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
			conn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			requests <- name + "/websocket"
			_ = conn.Close()
			return
		}
		requests <- name + "/http"
		_, _ = io.WriteString(w, `{}`)
	}))
	t.Cleanup(server.Close)
	return server
}

func TestSelectedChannelEndpointStaysFixedAcrossTransportConstruction(t *testing.T) {
	requests := make(chan string, 4)
	first := newEndpointTransportServer(t, "first", requests)
	second := newEndpointTransportServer(t, "second", requests)
	primary := first.URL
	channel := &model.Channel{Id: 920104, Type: constant.ChannelTypeOpenAI, BaseURL: &primary, Key: "test-key"}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{second.URL}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	selectedURL := common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
	selectedName := "first"
	if selectedURL == second.URL {
		selectedName = "second"
	}
	info := &relaycommon.RelayInfo{RequestURLPath: "/v1/responses", UpstreamHTTPClient: first.Client()}
	info.InitChannelMeta(c)
	adaptor := GetAdaptor(constant.APITypeOpenAI)
	adaptor.Init(info)
	firstURL, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	repeatedURL, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	assert.Equal(t, firstURL, repeatedURL)

	response, err := relaychannel.DoApiRequest(adaptor, c, info, strings.NewReader(`{}`))
	require.NoError(t, err)
	require.NoError(t, response.Body.Close())
	assert.Equal(t, selectedName+"/http", <-requests)
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
	connection, err := relaychannel.DoWssRequest(adaptor, c, info, nil)
	require.NoError(t, err)
	require.NoError(t, connection.Close())
	assert.Equal(t, selectedName+"/websocket", <-requests)
	assert.Equal(t, selectedURL, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))

	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	assert.NotEqual(t, selectedURL, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl), "building/sending transports must not consume another round-robin turn")
}

func TestWebSocketHTTPRejectionDoesNotPenalizeEndpoint(t *testing.T) {
	reject := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	t.Cleanup(reject.Close)
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(other.Close)
	primary := reject.URL
	channel := &model.Channel{Id: 920106, Type: constant.ChannelTypeOpenAI, BaseURL: &primary, Key: "test-key"}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{other.URL}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	selected := common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
	info := &relaycommon.RelayInfo{RequestURLPath: "/v1/responses"}
	info.InitChannelMeta(c)
	adaptor := GetAdaptor(constant.APITypeOpenAI)
	adaptor.Init(info)
	connection, err := relaychannel.DoWssRequest(adaptor, c, info, nil)
	require.Error(t, err)
	assert.Nil(t, connection)
	assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyChannelEndpointTransportFailure))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	assert.NotEqual(t, selected, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	assert.Equal(t, selected, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl), "an HTTP rejection must not cool down the working route")
}

func TestHTTPTransportFailureMarksOnlySelectedEndpoint(t *testing.T) {
	closed := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	primary := closed.URL
	closed.Close()
	working := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(working.Close)
	channel := &model.Channel{Id: 920107, Type: constant.ChannelTypeOpenAI, BaseURL: &primary, Key: "test-key"}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{working.URL}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, primary))
	info := &relaycommon.RelayInfo{RequestURLPath: "/v1/responses", UpstreamHTTPClient: working.Client()}
	info.InitChannelMeta(c)
	adaptor := GetAdaptor(constant.APITypeOpenAI)
	adaptor.Init(info)
	response, err := relaychannel.DoApiRequest(adaptor, c, info, strings.NewReader(`{}`))
	require.Error(t, err)
	assert.Nil(t, response)
	assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyChannelEndpointTransportFailure))
	require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, channel, ""))
	assert.Equal(t, working.URL, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
	assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyChannelEndpointTransportFailure), "a later attempt must not inherit the previous route's health classification")
}

func TestProviderRequestsUseSelectedEntranceAndPreservePathPrefix(t *testing.T) {
	seen := make(chan string, 2)
	for _, tc := range []struct {
		name                 string
		channelType, apiType int
		path, upstreamPath   string
	}{
		{"xai-chat", constant.ChannelTypeXai, constant.APITypeXai, "/v1/chat/completions", "/v1/chat/completions"},
		{"xai-responses", constant.ChannelTypeXai, constant.APITypeXai, "/v1/responses", "/v1/responses"},
		{"xai-images", constant.ChannelTypeXai, constant.APITypeXai, "/v1/images/generations", "/v1/images/generations"},
		{"mistral-chat", constant.ChannelTypeMistral, constant.APITypeMistral, "/v1/chat/completions", "/v1/chat/completions"},
		{"perplexity-chat", constant.ChannelTypePerplexity, constant.APITypePerplexity, "/v1/chat/completions", "/chat/completions"},
		{"perplexity-responses", constant.ChannelTypePerplexity, constant.APITypePerplexity, "/v1/responses", "/v1/responses"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var urls []string
			for _, label := range []string{"one", "two"} {
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					seen <- label + r.URL.Path
					w.WriteHeader(http.StatusOK)
				}))
				t.Cleanup(srv.Close)
				urls = append(urls, srv.URL+"/edge")
			}
			ch := &model.Channel{Id: 920148, Type: tc.channelType, BaseURL: &urls[0], Key: "local-fixture"}
			ch.SetSetting(dto.ChannelSettings{BaseURLs: urls[1:], BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
			for _, label := range []string{"one", "two"} {
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, tc.path, nil)
				require.Nil(t, middleware.SetupContextForSelectedChannel(c, ch, "grok"))
				require.Nil(t, middleware.SelectChannelEndpointForAttempt(c, ch, ""))
				info := &relaycommon.RelayInfo{RequestURLPath: tc.path, UpstreamHTTPClient: http.DefaultClient}
				if tc.path == "/v1/responses" {
					info.RelayMode = relayconstant.RelayModeResponses
				}
				info.InitChannelMeta(c)
				adaptor := GetAdaptor(tc.apiType)
				adaptor.Init(info)
				resp, err := adaptor.DoRequest(c, info, strings.NewReader("{}"))
				require.NoError(t, err)
				require.NoError(t, resp.(*http.Response).Body.Close())
				assert.Equal(t, label+"/edge"+tc.upstreamPath, <-seen)
			}
		})
	}
}
