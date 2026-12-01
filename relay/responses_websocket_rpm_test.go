package relay

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestResponsesWebSocketFullRPMReturnsThrottleAndKeepsChannelsSchedulable(t *testing.T) {
	require.NoError(t, i18n.Init())
	database := setupRelayChannelDB(t)
	require.NoError(t, database.AutoMigrate(&model.Ability{}, &model.PerfMetric{}))
	server := miniredis.RunT(t)
	start := time.Unix(1_700_000_000, 0)
	server.SetTime(start)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	previousClient, previousRedis := common.RDB, common.RedisEnabled
	previousRetry, previousCount := common.RetryTimes, constant.CountToken
	previousFree := operation_setting.GetQuotaSetting().EnableFreeModelPreConsume
	previousRatios := ratio_setting.ModelRatio2JSONString()
	common.RDB, common.RedisEnabled, common.RetryTimes, constant.CountToken = client, true, 0, false
	operation_setting.GetQuotaSetting().EnableFreeModelPreConsume = false
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"ws-rpm-fixture":0}`))
	t.Cleanup(func() {
		common.RDB, common.RedisEnabled = previousClient, previousRedis
		common.RetryTimes, constant.CountToken = previousRetry, previousCount
		operation_setting.GetQuotaSetting().EnableFreeModelPreConsume = previousFree
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatios))
		require.NoError(t, client.Close())
	})
	for id := 1; id <= 2; id++ {
		channel := &model.Channel{Id: id, Name: "ws-rpm", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "fixture-key", Models: "ws-rpm-fixture", Group: "default", Priority: common.GetPointer(int64(3 - id))}
		channel.StatusCodeMapping = common.GetPointer(`{"429":200}`)
		channel.SetSetting(dto.ChannelSettings{ResponsesWebSocketEnabled: true})
		channel.SetOtherSettings(dto.ChannelOtherSettings{RPMLimit: 1})
		require.NoError(t, database.Create(channel).Error)
		require.NoError(t, channel.AddAbilities(database))
		require.Nil(t, service.AcquireChannelRPM(context.Background(), id, 1))
	}
	newContext := func() *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
		common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		return c
	}
	c := newContext()
	session := &responsesWSSession{}
	state := &responsesWSCallState{}
	apiErr := session.runCall(c, state, responsesWSCreateRequest{Request: dto.OpenAIResponsesRequest{Model: "ws-rpm-fixture"}})
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeChannelRPMExceeded, apiErr.GetErrorCode())
	assert.Equal(t, http.StatusTooManyRequests, apiErr.StatusCode, "channel upstream status mappings must not rewrite local RPM rejection")
	assert.Equal(t, []string{"1", "2"}, c.GetStringSlice("use_channel"))
	assert.False(t, state.closeAfter, "a local rolling-window rejection must not close the client socket")
	metrics, err := perfmetrics.Query(perfmetrics.QueryParams{Model: "ws-rpm-fixture", Hours: 1})
	require.NoError(t, err)
	assert.Empty(t, metrics.Groups, "local RPM rejection is not an upstream health failure")

	// Exhaustion keeps its 429, but a selection failure after the first RPM
	// rejection must remain a service error rather than hide a database fault.
	failingContext := newContext()
	require.NoError(t, database.Callback().Query().Before("gorm:query").Register("rpm_selection_failure", func(tx *gorm.DB) {
		if tx.Statement.Table == "abilities" && len(failingContext.GetStringSlice("use_channel")) > 0 {
			tx.AddError(errors.New("fixture database unavailable"))
		}
	}))
	apiErr = (&responsesWSSession{}).runCall(failingContext, &responsesWSCallState{}, responsesWSCreateRequest{Request: dto.OpenAIResponsesRequest{Model: "ws-rpm-fixture"}})
	require.NoError(t, database.Callback().Query().Remove("rpm_selection_failure"))
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeModelNotFound, apiErr.GetErrorCode())
	assert.Equal(t, http.StatusServiceUnavailable, apiErr.StatusCode)

	// A later request must still select a previously full channel. Admission
	// then prunes the old members and succeeds at the exact 60-second boundary.
	server.SetTime(start.Add(time.Minute))
	fresh := newContext()
	channel, selectErr, _ := selectResponsesWSChannel(fresh, "ws-rpm-fixture", &service.RetryParam{Ctx: fresh, TokenGroup: "default", ModelName: "ws-rpm-fixture"})
	require.Nil(t, selectErr)
	require.NotNil(t, channel)
	assert.Equal(t, 1, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, channel.Status)
	require.Nil(t, service.AcquireChannelRPM(context.Background(), channel.Id, 1))

	// Later generations on an established connection need a fresh admission
	// too, while a local rejection must leave that connection available.
	locked := &responsesWSSession{
		lockedChannelID: channel.Id, lockedKey: channel.Key, lockedModel: "ws-rpm-fixture", lockedGroup: "default",
		lockedContext: map[constant.ContextKey]any{
			constant.ContextKeyChannelId:             channel.Id,
			constant.ContextKeyChannelType:           channel.Type,
			constant.ContextKeyChannelKey:            channel.Key,
			constant.ContextKeyChannelBaseUrl:        channel.GetBaseURL(),
			constant.ContextKeyChannelHeaderOverride: channel.GetHeaderOverride(),
		},
	}
	state = &responsesWSCallState{}
	apiErr = locked.runCall(newContext(), state, responsesWSCreateRequest{Request: dto.OpenAIResponsesRequest{Model: "ws-rpm-fixture"}})
	require.NotNil(t, apiErr)
	assert.Equal(t, types.ErrorCodeChannelRPMExceeded, apiErr.GetErrorCode())
	assert.Equal(t, http.StatusTooManyRequests, apiErr.StatusCode)
	assert.False(t, state.closeAfter)
}
