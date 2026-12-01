package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelRPMRetryPreservesRoutingConstraints(t *testing.T) {
	for _, tc := range []struct {
		name        string
		setup       func(*gin.Context)
		retries     int
		unavailable bool
		want        string
	}{
		{name: "full channel tries another candidate", retries: 1, want: "retry"},
		{name: "local candidate selection does not consume upstream retries", want: "retry"},
		{name: "cross group can continue", setup: func(c *gin.Context) {
			common.SetContextKey(c, constant.ContextKeyTokenCrossGroupRetry, true)
		}, want: "retry"},
		{name: "token pin", retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceToken, Rank: dto.PinRankToken, RetryMode: dto.PinRetrySingleAttempt})
		}, want: "stop"},
		{name: "origin task stays pinned", retries: 1, setup: func(c *gin.Context) {
			GetChannelConstraints(c).AddPin(dto.ChannelPin{ChannelId: 1, Source: dto.PinSourceOriginTask, Rank: dto.PinRankOriginTask, RetryMode: dto.PinRetrySameChannel})
		}, want: "stop"},
		{name: "specific channel", retries: 1, setup: func(c *gin.Context) { c.Set("specific_channel_id", 1) }, want: "stop"},
		{name: "strict session", retries: 1, setup: func(c *gin.Context) { c.Set(ginKeyChannelAffinitySkipRetry, true) }, want: "stop"},
		{name: "response already started", retries: 1, setup: func(c *gin.Context) { c.Writer.WriteHeaderNow() }, want: "stop"},
		{name: "client canceled", retries: 1, setup: func(c *gin.Context) {
			ctx, cancel := context.WithCancel(c.Request.Context())
			cancel()
			c.Request = c.Request.WithContext(ctx)
		}, want: "stop"},
		{name: "redis unavailable fails closed", retries: 5, unavailable: true, want: "stop"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			if tc.setup != nil {
				tc.setup(c)
			}
			err := channelRPMExceeded(1, 1)
			if tc.unavailable {
				err = channelRPMUnavailable(errors.New("redis down"))
			}
			assert.Equal(t, tc.want, DecideRelayRetry(c, err, tc.retries).Action)
		})
	}
}

func TestChannelRPMExclusionIsScopedToCurrentRequest(t *testing.T) {
	db := setupChannelSelectTestDB(t)
	seedChannelSelectAbility(t, db, 1, "default", "rpm-model")
	seedChannelSelectAbility(t, db, 2, "default", "rpm-model")
	model.InitChannelCache()
	for _, cached := range []bool{false, true} {
		common.MemoryCacheEnabled = cached
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		param := &RetryParam{Ctx: c, TokenGroup: "default", ModelName: "rpm-model"}
		first, _, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.NotNil(t, first)
		ExcludeChannelRPMForRequest(c, first.Id)
		second, _, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.NotNil(t, second)
		assert.NotEqual(t, first.Id, second.Id)
		ExcludeChannelRPMForRequest(c, second.Id)
		none, _, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		assert.Nil(t, none)

		fresh, _ := gin.CreateTestContext(httptest.NewRecorder())
		param.Ctx = fresh
		nextRequest, _, err := CacheGetRandomSatisfiedChannel(param)
		require.NoError(t, err)
		require.NotNil(t, nextRequest, "a new request must recheck the full channel rather than inherit an exclusion")
		assert.Equal(t, common.ChannelStatusEnabled, nextRequest.Status)
	}
}

func TestChannelRPMDoesNotRequestChannelDisable(t *testing.T) {
	previous := common.AutomaticDisableChannelEnabled
	common.AutomaticDisableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled = previous })
	for _, err := range []*types.NewAPIError{channelRPMExceeded(1, 1), channelRPMUnavailable(errors.New("redis down"))} {
		assert.False(t, ShouldDisableChannel(err))
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set("auto_ban", true)
		RequestPolicy(c).BeginAttempt(&model.Channel{Id: 1}, "default")
		RecordPolicyFailure(c, 1, err, DecideRelayRetry(c, err, 1))
		events := RequestPolicy(c).Events()
		require.Len(t, events, 3)
		assert.Equal(t, "routing", events[1].ErrorSource)
		assert.Equal(t, "unchanged", events[2].Health)
		assert.False(t, types.IsRecordErrorLog(err))
	}
}
