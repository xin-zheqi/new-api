package middleware

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

const selectedChannelContextKey = "selected_channel_snapshot"

// GetSelectedChannel returns the distributor's existing channel snapshot. The
// first relay attempt can select its endpoint without another cache/SQL lookup.
func GetSelectedChannel(c *gin.Context) *model.Channel {
	channel, _ := c.Get(selectedChannelContextKey)
	selected, _ := channel.(*model.Channel)
	return selected
}

// SelectChannelEndpointForAttempt runs after channel setup, once per actual
// attempt. Keeping it separate prevents initial distribution from advancing
// round-robin state before the relay's retry loop has started.
func SelectChannelEndpointForAttempt(c *gin.Context, channel *model.Channel, pinnedURL string) *types.NewAPIError {
	baseURL := pinnedURL
	if baseURL == "" {
		var err error
		baseURL, err = service.SelectChannelEndpoint(channel)
		if err != nil {
			return types.NewError(err, types.ErrorCode("channel_endpoints_unavailable"))
		}
	}
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, baseURL)
	common.SetContextKey(c, constant.ContextKeyChannelMultiURL, service.ChannelHasMultipleEndpoints(channel))
	common.SetContextKey(c, constant.ContextKeyChannelEndpointTransportFailure, false)
	return nil
}
