package service

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// IsChannelEndpointTransportFailure separates a failed entry point from a
// failed credential/account. The transport sets the marker only when no HTTP
// response was received; rejected WebSocket upgrades remain business errors.
func IsChannelEndpointTransportFailure(c *gin.Context, err *types.NewAPIError) bool {
	return c != nil && err != nil && err.GetErrorCode() == types.ErrorCodeDoRequestFailed &&
		common.GetContextKeyBool(c, constant.ContextKeyChannelMultiURL) &&
		common.GetContextKeyBool(c, constant.ContextKeyChannelEndpointTransportFailure)
}
