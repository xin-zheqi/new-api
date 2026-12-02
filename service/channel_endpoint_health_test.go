package service

import (
	"errors"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEndpointTransportHealthPreservesBusinessAndSingleURLRules(t *testing.T) {
	previousEnabled := common.AutomaticDisableChannelEnabled
	previousRanges := operation_setting.AutomaticDisableStatusCodeRanges
	common.AutomaticDisableChannelEnabled = true
	operation_setting.AutomaticDisableStatusCodeRanges = []operation_setting.StatusCodeRange{{Start: 401, End: 403}, {Start: 500, End: 599}}
	t.Cleanup(func() {
		common.AutomaticDisableChannelEnabled = previousEnabled
		operation_setting.AutomaticDisableStatusCodeRanges = previousRanges
	})
	for _, tc := range []struct {
		name                string
		multiURL            bool
		transportFailure    bool
		code                types.ErrorCode
		status              int
		wantEndpointFailure bool
	}{
		{name: "one route disconnected", multiURL: true, transportFailure: true, code: types.ErrorCodeDoRequestFailed, status: 500, wantEndpointFailure: true},
		{name: "single URL keeps existing policy", transportFailure: true, code: types.ErrorCodeDoRequestFailed, status: 500},
		{name: "websocket auth rejection", multiURL: true, code: types.ErrorCodeDoRequestFailed, status: 401},
		{name: "business forbidden", multiURL: true, transportFailure: true, code: types.ErrorCodeBadResponseStatusCode, status: 403},
		{name: "business server error", multiURL: true, code: types.ErrorCodeBadResponseStatusCode, status: 503},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			common.SetContextKey(c, constant.ContextKeyChannelMultiURL, tc.multiURL)
			common.SetContextKey(c, constant.ContextKeyChannelEndpointTransportFailure, tc.transportFailure)
			c.Set("auto_ban", true)
			apiErr := types.NewOpenAIError(errors.New("upstream failure"), tc.code, tc.status)
			require.True(t, ShouldDisableChannel(apiErr), "fixture must match the administrator's original disable rule")
			assert.Equal(t, tc.wantEndpointFailure, IsChannelEndpointTransportFailure(c, apiErr))
			RecordPolicyFailure(c, 1, apiErr, PolicyDecision{Action: "retry"})
			events := RequestPolicy(c).Events()
			require.Len(t, events, 2)
			if tc.wantEndpointFailure {
				assert.Equal(t, "unchanged", events[1].Health)
			} else {
				assert.Equal(t, "channel_disable_requested", events[1].Health)
			}
		})
	}
}
