package controller

import (
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTaskRPMRejectionRetainsLocalLimiterError(t *testing.T) {
	for _, tc := range []struct {
		code   types.ErrorCode
		status int
		retry  bool
	}{
		{types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests, true},
		{types.ErrorCodeChannelRPMUnavailable, http.StatusServiceUnavailable, false},
	} {
		apiErr := types.NewErrorWithStatusCode(errors.New("local limiter"), tc.code, tc.status, types.ErrOptionWithNoRecordErrorLog())
		taskErr := service.TaskErrorWrapperLocal(apiErr, "do_request_failed", http.StatusInternalServerError)
		c := newPinRetryContext()
		assert.Same(t, apiErr, taskSubmissionAPIError(taskErr))
		assert.Equal(t, tc.retry, shouldRetryTaskRelay(c, 1, taskErr, 1))
		assert.Equal(t, tc.retry, decideTaskRetry(c, taskErr, 1).Action == "retry")
	}
}

func TestPinnedTaskRPMRejectionStopsWithoutChannelHealthFailure(t *testing.T) {
	previous := common.RetryTimes
	common.RetryTimes = 3
	t.Cleanup(func() { common.RetryTimes = previous })
	c := taskSubmissionTestContext()
	billingEvents := make([]string, 0, 1)
	billing := &taskSubmissionTestBilling{events: &billingEvents}
	info := taskSubmissionRelayInfo(billing)
	apiErr := types.NewErrorWithStatusCode(errors.New("RPM full"), types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests, types.ErrOptionWithNoRecordErrorLog())
	calls := 0
	outcome, taskErr := executeTaskSubmissionWith(c, info, func(*gin.Context, *relaycommon.RelayInfo) (*relay.TaskSubmitResult, *dto.TaskError) {
		calls++
		return nil, service.TaskErrorWrapper(apiErr, string(apiErr.GetErrorCode()), apiErr.StatusCode)
	})
	assert.Nil(t, outcome)
	require.NotNil(t, taskErr)
	assert.Equal(t, http.StatusTooManyRequests, taskErr.StatusCode)
	assert.Equal(t, 1, calls, "an origin task cannot move to another upstream or immediately retry a full one")
	assert.Equal(t, 1, billing.refunds, "local throttling must refund the request precharge")
	assert.Equal(t, []string{"refund"}, billingEvents)
	events := service.RequestPolicy(c).Events()
	require.Len(t, events, 3)
	assert.Equal(t, "pinned_channel", events[2].Decision.Reason)
	assert.Equal(t, "unchanged", events[2].Health)
}

func TestGetChannelAfterRPMExhaustionRetainsThrottle(t *testing.T) {
	db := requestPolicyRoutingDB(t, "sqlite", "")
	channel := &model.Channel{Id: 1, Name: "rpm-test", Type: 1, Key: "test-only", Status: common.ChannelStatusEnabled, Models: "policy-test", Group: "default"}
	require.NoError(t, db.Create(channel).Error)
	require.NoError(t, channel.AddAbilities(db))
	c := newPinRetryContext()
	service.ExcludeChannelRPMForRequest(c, channel.Id)
	apiErr := types.NewErrorWithStatusCode(errors.New("RPM full"), types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests, types.ErrOptionWithNoRecordErrorLog())
	info := &relaycommon.RelayInfo{
		OriginModelName: "policy-test",
		ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: channel.Id},
		LastError:       apiErr,
	}
	selected, err := getChannel(c, info, &service.RetryParam{Ctx: c, TokenGroup: "default", ModelName: "policy-test"})
	assert.Nil(t, selected)
	assert.Same(t, apiErr, err, "all candidates being temporarily full must remain a 429 rather than become a missing-channel 500")
}

func TestTaskRPMRoutingSkipsFullCandidatesWithoutSpendingUpstreamRetries(t *testing.T) {
	previous := common.RetryTimes
	previousGroups := setting.UserUsableGroups2JSONString()
	previousRatios := ratio_setting.GroupRatio2JSONString()
	common.RetryTimes = 0
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1}`))
	t.Cleanup(func() {
		common.RetryTimes = previous
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousRatios))
	})
	for _, tokenGroup := range []string{"default", "default,vip", "auto"} {
		for _, cached := range []bool{false, true} {
			for _, allFull := range []bool{false, true} {
				name := fmt.Sprintf("%s/cached=%t/another candidate is admitted", tokenGroup, cached)
				if allFull {
					name = fmt.Sprintf("%s/cached=%t/all candidates are full", tokenGroup, cached)
				}
				t.Run(name, func(t *testing.T) {
					db := requestPolicyRoutingDB(t, "sqlite", "")
					for id := 1; id <= 3; id++ {
						priority := int64(4 - id)
						group := "default"
						if tokenGroup != "default" && id == 3 {
							group = "vip"
						}
						channel := &model.Channel{Id: id, Name: "rpm-test", Type: 1, Key: "test-only", Status: common.ChannelStatusEnabled, Models: "policy-test", Group: group, Priority: &priority}
						require.NoError(t, db.Create(channel).Error)
						require.NoError(t, channel.AddAbilities(db))
					}
					common.MemoryCacheEnabled = cached
					model.InitChannelCache()
					c := taskSubmissionTestContext()
					common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
					common.SetContextKey(c, constant.ContextKeyTokenCrossGroupRetry, true)
					common.SetContextKey(c, constant.ContextKeyTokenAutoGroups, []string{"default", "vip"})
					info := taskSubmissionRelayInfo(nil)
					info.TokenGroup, info.OriginModelName = tokenGroup, "policy-test"
					info.LockedChannel = nil
					var selected []int
					_, taskErr := executeTaskSubmissionWith(c, info, func(c *gin.Context, _ *relaycommon.RelayInfo) (*relay.TaskSubmitResult, *dto.TaskError) {
						id := c.GetInt("channel_id")
						selected = append(selected, id)
						if id == 3 && !allFull {
							return nil, service.TaskErrorWrapperLocal(errors.New("fixture ends before upstream submission"), "fixture_stop", http.StatusForbidden)
						}
						apiErr := types.NewErrorWithStatusCode(errors.New("RPM full"), types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests, types.ErrOptionWithNoRecordErrorLog())
						return nil, service.TaskErrorWrapper(apiErr, string(apiErr.GetErrorCode()), apiErr.StatusCode)
					})
					require.NotNil(t, taskErr)
					assert.Equal(t, []int{1, 2, 3}, selected, "each local candidate is checked once, in priority order, even when upstream retry count is zero")
					if allFull {
						assert.Equal(t, http.StatusTooManyRequests, taskErr.StatusCode)
						assert.True(t, service.IsChannelRPMExceeded(taskSubmissionAPIError(taskErr)))
					} else {
						assert.Equal(t, "fixture_stop", taskErr.Code)
					}
					assert.False(t, c.Writer.Written())
				})
			}
		}
	}
}

func TestTaskRPMCandidateSkipPreservesOrdinaryUpstreamRetryBudget(t *testing.T) {
	previous := common.RetryTimes
	common.RetryTimes = 0
	t.Cleanup(func() { common.RetryTimes = previous })
	db := requestPolicyRoutingDB(t, "sqlite", "")
	for id := 1; id <= 3; id++ {
		priority := int64(4 - id)
		channel := &model.Channel{Id: id, Name: "rpm-test", Type: 1, Key: "test-only", Status: common.ChannelStatusEnabled, Models: "policy-test", Group: "default", Priority: &priority}
		require.NoError(t, db.Create(channel).Error)
		require.NoError(t, channel.AddAbilities(db))
	}
	c := taskSubmissionTestContext()
	info := taskSubmissionRelayInfo(nil)
	info.TokenGroup, info.OriginModelName, info.LockedChannel = "default", "policy-test", nil
	var selected []int
	_, taskErr := executeTaskSubmissionWith(c, info, func(c *gin.Context, _ *relaycommon.RelayInfo) (*relay.TaskSubmitResult, *dto.TaskError) {
		id := c.GetInt("channel_id")
		selected = append(selected, id)
		if id == 1 {
			apiErr := types.NewErrorWithStatusCode(errors.New("RPM full"), types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests, types.ErrOptionWithNoRecordErrorLog())
			return nil, service.TaskErrorWrapper(apiErr, string(apiErr.GetErrorCode()), apiErr.StatusCode)
		}
		return nil, service.TaskErrorWrapperLocal(errors.New("upstream unavailable"), "upstream_fixture", http.StatusInternalServerError)
	})
	require.NotNil(t, taskErr)
	assert.Equal(t, []int{1, 2}, selected, "RPM skips must not grant an extra retry after a real upstream failure")
	assert.Equal(t, http.StatusInternalServerError, taskErr.StatusCode)
}

func TestLegacyFixedChannelStopsAfterRPMRejection(t *testing.T) {
	c := newPinRetryContext()
	apiErr := types.NewErrorWithStatusCode(errors.New("RPM full"), types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests)
	selected, err := getChannel(c, &relaycommon.RelayInfo{LastError: apiErr}, &service.RetryParam{Ctx: c})
	assert.Nil(t, selected)
	assert.Same(t, apiErr, err)
}
