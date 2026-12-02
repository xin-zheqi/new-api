package middleware

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelEndpointSelectedOnceAfterDistribution(t *testing.T) {
	primary := "https://primary.example"
	channel := &model.Channel{Id: 920101, Type: constant.ChannelTypeOpenAI, Key: "test-key", BaseURL: &primary}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://secondary.example"}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())

	// The distributor and relay may both set up channel metadata. Neither
	// setup is a transport attempt and neither may consume a round-robin turn.
	require.Nil(t, SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, ""))
	first := common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
	assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL))
	assert.Equal(t, primary, channel.GetBaseURL(), "selection must not mutate shared channel configuration")

	// Origin-task affinity does not advance the selector for new requests.
	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, "https://pinned.example"))
	assert.Equal(t, "https://pinned.example", common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
	require.Nil(t, SetupContextForSelectedChannel(c, channel, "model"))
	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, ""))
	second := common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl)
	assert.NotEqual(t, first, second)
	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, ""))
	assert.Equal(t, first, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
}

func TestSingleChannelEndpointRetainsExactURLAndClearsMultiFlag(t *testing.T) {
	primary := "https://single.example/path/"
	channel := &model.Channel{Id: 920102, Type: constant.ChannelTypeOpenAI, Key: "test-key", BaseURL: &primary}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelMultiURL, true)

	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, ""))
	assert.Equal(t, primary, common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl))
	assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL))
	require.Nil(t, SelectChannelEndpointForAttempt(c, channel, primary))
	assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL), "legacy task affinity must not turn a single endpoint into a multi-URL submission")
}
