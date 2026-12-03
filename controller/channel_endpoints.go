package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

func GetChannelEndpoints(c *gin.Context) {
	// ChannelRead masks saved URLs. Keep that boundary for this detailed view,
	// since an administrator may have routing access without sensitive access.
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelSensitiveWrite) {
		common.ApiErrorI18n(c, i18n.MsgAuthInsufficientPrivilege)
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 || len(c.Query("node")) > 128 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	channel, err := model.GetChannelURLConfig(c.Request.Context(), id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	status, err := service.GetChannelURLStatus(c.Request.Context(), channel, strings.TrimSpace(c.Query("node")))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	status.StrategyLocked = channel.URLStrategyManaged()
	common.ApiSuccess(c, status)
}

func RefreshChannelEndpoints(c *gin.Context) {
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelSensitiveWrite) {
		common.ApiErrorI18n(c, i18n.MsgAuthInsufficientPrivilege)
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	var request struct {
		URL  string `json:"url"`
		Node string `json:"node"`
	}
	// Refresh accepts only a small saved endpoint selector, never a probe URL
	// list or request headers/body supplied by a browser.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	if common.DecodeJson(c.Request.Body, &request) != nil || len(request.Node) > 128 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	channel, err := model.GetChannelURLConfig(c.Request.Context(), id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if request.URL != "" && !channel.ContainsBaseURL(request.URL) {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if request.URL != "" {
		request.URL, err = dto.NormalizeChannelBaseURL(request.URL)
		if err != nil {
			common.ApiErrorI18n(c, i18n.MsgInvalidParams)
			return
		}
	}
	status, err := service.RefreshChannelURLs(c.Request.Context(), channel, request.URL, strings.TrimSpace(request.Node))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	status.StrategyLocked = channel.URLStrategyManaged()
	common.ApiSuccess(c, status)
}

func UpdateChannelEndpointStrategy(c *gin.Context) {
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelSensitiveWrite) {
		common.ApiErrorI18n(c, i18n.MsgAuthInsufficientPrivilege)
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	var request struct {
		Strategy string `json:"strategy"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512)
	if err != nil || id <= 0 || common.DecodeJson(c.Request.Body, &request) != nil {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	if err := model.UpdateChannelURLStrategy(c.Request.Context(), id, request.Strategy); err != nil {
		common.ApiError(c, err)
		return
	}
	service.NotifyChannelURLStrategyChange(id)
	recordManageAudit(c, "channel.update", map[string]interface{}{"id": id, "changed_fields": []string{"base_url_strategy"}})
	common.ApiSuccess(c, gin.H{"strategy": request.Strategy})
}
