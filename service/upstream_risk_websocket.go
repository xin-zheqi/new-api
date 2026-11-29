package service

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

// NewUpstreamRiskWebSocketRequestObserver binds one raw client event to its
// upstream response. It does not place event data on the shared Gin context.
func NewUpstreamRiskWebSocketRequestObserver(c *gin.Context, info *relaycommon.RelayInfo, clientMessage []byte) func([]byte) {
	if !common.IsUpstreamRiskRecordingEnabled() || c == nil || c.Request == nil || info == nil {
		return nil
	}
	request := &upstreamRiskRequest{
		Method:   c.Request.Method,
		URI:      c.Request.URL.RequestURI(),
		Protocol: c.Request.Proto,
		Host:     c.Request.Host,
		Remote:   common.GetClientIP(c),
		Bytes:    int64(len(clientMessage)),
		captured: true,
	}
	if headers, ok := c.Get(upstreamRiskHeadersKey); ok {
		request.Headers, _ = headers.(http.Header)
	}
	if request.Headers == nil {
		request.Headers = c.Request.Header.Clone()
	}
	if len(clientMessage) > upstreamRiskMaxRequestBytes {
		request.raw = append([]byte(nil), clientMessage[:upstreamRiskMaxRequestBytes]...)
		request.truncated = true
	} else {
		request.raw = append([]byte(nil), clientMessage...)
	}

	requestContext := c.Copy()
	requestContext.Set(upstreamRiskRequestKey, request)
	observation := newUpstreamRiskObservation(requestContext, info, 0, nil)
	if observation == nil {
		return nil
	}
	return observation.observe
}
