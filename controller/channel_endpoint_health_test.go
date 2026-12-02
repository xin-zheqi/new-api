package controller

import (
	"errors"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestMultiURLEndpointFailureDoesNotDisableEntireChannel(t *testing.T) {
	previousEnabled := common.AutomaticDisableChannelEnabled
	previousRanges := operation_setting.AutomaticDisableStatusCodeRanges
	common.AutomaticDisableChannelEnabled = true
	operation_setting.AutomaticDisableStatusCodeRanges = []operation_setting.StatusCodeRange{{Start: 401, End: 403}, {Start: 500, End: 599}}
	t.Cleanup(func() {
		common.AutomaticDisableChannelEnabled = previousEnabled
		operation_setting.AutomaticDisableStatusCodeRanges = previousRanges
	})
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyChannelMultiURL, true)
	common.SetContextKey(c, constant.ContextKeyChannelEndpointTransportFailure, true)
	transportErr := types.NewErrorWithStatusCode(errors.New("connection refused"), types.ErrorCodeDoRequestFailed, 500)
	assert.False(t, shouldDisableChannelForRelayError(c, transportErr))
	for _, status := range []int{401, 403, 503} {
		businessErr := types.NewOpenAIError(errors.New("upstream response"), types.ErrorCodeBadResponseStatusCode, status)
		assert.True(t, shouldDisableChannelForRelayError(c, businessErr))
	}
	common.SetContextKey(c, constant.ContextKeyChannelMultiURL, false)
	assert.True(t, shouldDisableChannelForRelayError(c, transportErr), "single URL retains the original automatic disable rule")

	// First-response timeout has its own explicit administrator switch.
	common.SetContextKey(c, constant.ContextKeyChannelMultiURL, true)
	common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{FirstResponseTimeoutAutoBan: true})
	firstResponseErr := types.NewErrorWithStatusCode(errors.New("first response timeout"), types.ErrorCodeChannelFirstResponseTimeout, 502)
	assert.True(t, shouldDisableChannelForRelayError(c, firstResponseErr))
}
