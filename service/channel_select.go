package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func GetChannelConstraints(c *gin.Context) *dto.ChannelConstraints {
	if c == nil {
		return &dto.ChannelConstraints{}
	}
	if existing, ok := common.GetContextKeyType[*dto.ChannelConstraints](c, constant.ContextKeyChannelConstraints); ok && existing != nil {
		return existing
	}
	constraints := &dto.ChannelConstraints{}
	common.SetContextKey(c, constant.ContextKeyChannelConstraints, constraints)
	return constraints
}

func AppendTaskPluginIdentityFilter(c *gin.Context, pluginKey string) {
	if c == nil {
		return
	}
	GetChannelConstraints(c).AddFilter(dto.ChannelFilter{
		Kind:                   dto.FilterTaskPluginIdentity,
		TaskPluginKey:          pluginKey,
		TaskPluginChannelTypes: pinnedTaskPluginChannelTypes(c, pluginKey),
	})
}

// ExcludeChannelRPMForRequest skips a full channel only within this request.
// It never changes channel status or shared cache eligibility. A subsequent
// request rechecks Redis and prunes the expired rolling-window members.
func ExcludeChannelRPMForRequest(c *gin.Context, channelID int) {
	if c == nil || channelID <= 0 {
		return
	}
	constraints := GetChannelConstraints(c)
	for i := range constraints.Filters {
		filter := &constraints.Filters[i]
		if filter.Kind != dto.FilterChannelRPMBlocked {
			continue
		}
		for _, id := range filter.ChannelIDs {
			if id == channelID {
				return
			}
		}
		filter.ChannelIDs = append(filter.ChannelIDs, channelID)
		return
	}
	constraints.AddFilter(dto.ChannelFilter{Kind: dto.FilterChannelRPMBlocked, ChannelIDs: []int{channelID}})
}

type RetryParam struct {
	Ctx                *gin.Context
	TokenGroup         string
	ModelName          string
	RequestPath        string
	Retry              *int
	resetNextTry       bool
	selectedGroupIndex *int
	selectedRetry      int
}

func (p *RetryParam) GetRetry() int {
	if p.Retry == nil {
		return 0
	}
	return *p.Retry
}

func (p *RetryParam) SetRetry(retry int) {
	p.Retry = &retry
}

func (p *RetryParam) IncreaseRetry() {
	if p.resetNextTry {
		p.resetNextTry = false
		return
	}
	if p.Retry == nil {
		p.Retry = new(int)
	}
	*p.Retry++
}

func (p *RetryParam) ResetRetryNextTry() {
	p.resetNextTry = true
}

// RetryAfterRPMRejection keeps local admission checks outside the upstream
// retry budget. Ordered routing may already have prepared the next group;
// restore this attempt's group so its remaining candidates are checked first.
func (p *RetryParam) RetryAfterRPMRejection() {
	if p.selectedGroupIndex != nil {
		common.SetContextKey(p.Ctx, constant.ContextKeyAutoGroupIndex, *p.selectedGroupIndex)
		common.SetContextKey(p.Ctx, constant.ContextKeyCrossGroupExhausted, false)
		p.SetRetry(p.selectedRetry)
	}
	p.ResetRetryNextTry()
}

func getCurrentGroupIndex(ctx *gin.Context) int {
	startGroupIndex := 0
	if lastGroupIndex, exists := common.GetContextKey(ctx, constant.ContextKeyAutoGroupIndex); exists {
		if idx, ok := lastGroupIndex.(int); ok && idx > 0 {
			startGroupIndex = idx
		}
	}
	return startGroupIndex
}

func getCrossGroupPrimaryIndex(ctx *gin.Context) (int, bool) {
	if primaryIndex, exists := common.GetContextKey(ctx, constant.ContextKeyCrossGroupPrimaryIndex); exists {
		if idx, ok := primaryIndex.(int); ok {
			return idx, true
		}
	}
	return 0, false
}

func getChannelFromOrderedGroups(param *RetryParam, routeGroups []string, filters []dto.ChannelFilter) (*model.Channel, string, error) {
	var channel *model.Channel
	var err error
	selectGroup := param.TokenGroup
	startGroupIndex := getCurrentGroupIndex(param.Ctx)
	crossGroupRetry := common.GetContextKeyBool(param.Ctx, constant.ContextKeyTokenCrossGroupRetry)
	common.SetContextKey(param.Ctx, constant.ContextKeyCrossGroupExhausted, startGroupIndex >= len(routeGroups))

	for i := startGroupIndex; i < len(routeGroups); i++ {
		group := routeGroups[i]
		priorityRetry := param.GetRetry()
		if primaryIndex, ok := getCrossGroupPrimaryIndex(param.Ctx); ok && i != primaryIndex {
			priorityRetry = 0
		} else if crossGroupRetry && i > startGroupIndex {
			priorityRetry = 0
		}
		logger.LogDebug(param.Ctx, "Selecting group: %s, priorityRetry: %d", group, priorityRetry)

		channel, err = model.GetRandomSatisfiedChannel(group, param.ModelName, priorityRetry, filters)
		if err != nil {
			return nil, group, err
		}
		if channel == nil {
			logger.LogDebug(param.Ctx, "No available channel in group %s for model %s at priorityRetry %d, trying next group", group, param.ModelName, priorityRetry)
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i+1)
			if crossGroupRetry {
				param.SetRetry(0)
			}
			continue
		}

		common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, group)
		selectGroup = group
		param.selectedGroupIndex = common.GetPointer(i)
		param.selectedRetry = param.GetRetry()
		primaryIndex, primaryExists := getCrossGroupPrimaryIndex(param.Ctx)
		if !primaryExists {
			common.SetContextKey(param.Ctx, constant.ContextKeyCrossGroupPrimaryIndex, i)
			primaryIndex = i
		}

		shouldAdvance := false
		if crossGroupRetry {
			if i == primaryIndex {
				shouldAdvance = param.GetRetry() >= common.RetryTimes
			} else {
				shouldAdvance = true
			}
		}

		if shouldAdvance {
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i+1)
			common.SetContextKey(param.Ctx, constant.ContextKeyCrossGroupExhausted, !hasLaterCandidate(routeGroups, i+1, param.ModelName, filters))
			param.SetRetry(0)
			param.ResetRetryNextTry()
		} else {
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i)
			common.SetContextKey(param.Ctx, constant.ContextKeyCrossGroupExhausted, false)
		}
		return channel, selectGroup, nil
	}
	common.SetContextKey(param.Ctx, constant.ContextKeyCrossGroupExhausted, true)
	return nil, selectGroup, nil
}

func hasLaterCandidate(routeGroups []string, startIndex int, modelName string, filters []dto.ChannelFilter) bool {
	if startIndex >= len(routeGroups) {
		return false
	}
	for i := startIndex; i < len(routeGroups); i++ {
		channel, err := model.GetRandomSatisfiedChannel(routeGroups[i], modelName, 0, filters)
		if err == nil && channel != nil {
			return true
		}
	}
	return false
}

// CacheGetRandomSatisfiedChannel selects a channel for single, auto, or ordered multi-group tokens.
// For auto and multi-group tokens, groups are checked in order and the selected concrete
// group is stored in ContextKeyAutoGroup for downstream pricing and logging.
func CacheGetRandomSatisfiedChannel(param *RetryParam) (*model.Channel, string, error) {
	var channel *model.Channel
	var err error
	selectGroup := param.TokenGroup
	userGroup := common.GetContextKeyString(param.Ctx, constant.ContextKeyUserGroup)
	filters := append([]dto.ChannelFilter(nil), GetChannelConstraints(param.Ctx).Filters...)
	if param.RequestPath != "" {
		hasRequestPathFilter := false
		for _, filter := range filters {
			if filter.Kind == dto.FilterRequestPath && filter.RequestPath == param.RequestPath {
				hasRequestPathFilter = true
				break
			}
		}
		if !hasRequestPathFilter {
			filters = append(filters, dto.ChannelFilter{Kind: dto.FilterRequestPath, RequestPath: param.RequestPath})
		}
	}
	tokenGroups := model.NormalizeTokenGroupList(param.TokenGroup)

	if len(tokenGroups) == 1 && tokenGroups[0] == "auto" {
		autoGroups := GetRequestAutoGroups(param.Ctx, userGroup)
		if len(autoGroups) == 0 {
			return nil, selectGroup, errors.New("auto groups is not enabled")
		}
		channel, selectGroup, err = getChannelFromOrderedGroups(param, autoGroups, filters)
		if err != nil {
			return nil, selectGroup, err
		}
	} else if len(tokenGroups) > 1 {
		channel, selectGroup, err = getChannelFromOrderedGroups(param, tokenGroups, filters)
		if err != nil {
			return nil, selectGroup, err
		}
	} else {
		channel, err = model.GetRandomSatisfiedChannel(
			param.TokenGroup,
			param.ModelName,
			param.GetRetry(),
			filters,
		)
		if err != nil {
			return nil, param.TokenGroup, err
		}
	}
	return channel, selectGroup, nil
}

func pinnedTaskPluginChannelTypes(c *gin.Context, expected string) []int {
	if c == nil || expected == "" {
		return nil
	}
	if value, exists := c.Get(jsplugin.ContextKeyPinnedEndpoint); exists {
		pinned, ok := value.(jsplugin.PinnedEndpoint)
		if ok && pinned.Generation != nil && len(pinned.Candidates) > 1 {
			expectedFound := false
			channelTypes := make([]int, 0, len(pinned.Candidates))
			seen := make(map[int]struct{}, len(pinned.Candidates))
			for _, candidate := range pinned.Candidates {
				if candidate.Plugin == nil {
					continue
				}
				if candidate.Plugin.Meta.Key == expected {
					expectedFound = true
				}
				for _, channelType := range candidate.Plugin.Meta.ChannelTypes {
					if channelType == 0 || channelType == constant.ChannelTypeTaskPlugin {
						continue
					}
					if _, duplicate := seen[channelType]; duplicate {
						continue
					}
					if plugin, indexed := pinned.Generation.GetByChannelType(channelType); indexed && plugin == candidate.Plugin {
						seen[channelType] = struct{}{}
						channelTypes = append(channelTypes, channelType)
					}
				}
			}
			if expectedFound {
				return channelTypes
			}
		}
	}
	value, exists := c.Get(jsplugin.ContextKeyPinnedPlugin)
	pinned, ok := value.(jsplugin.PinnedPlugin)
	if !exists || !ok || pinned.Generation == nil || pinned.Plugin == nil || pinned.Plugin.Meta.Key != expected {
		return nil
	}
	channelTypes := make([]int, 0, len(pinned.Plugin.Meta.ChannelTypes))
	for _, channelType := range pinned.Plugin.Meta.ChannelTypes {
		if channelType == 0 || channelType == constant.ChannelTypeTaskPlugin {
			continue
		}
		channelTypes = append(channelTypes, channelType)
	}
	if len(channelTypes) == 0 {
		return nil
	}
	return channelTypes
}

// ChannelSelectError explains why SelectChannelForRequest found no channel.
// Callers render it for their transport: the HTTP distributor localizes
// MessageID with its own helpers and the Responses WebSocket relay wraps it in
// a NewAPIError. Message is set instead of MessageID when the text is a fixed
// error code that clients match on.
type ChannelSelectError struct {
	StatusCode int
	Code       types.ErrorCode
	MessageID  string
	Params     map[string]any
	Message    string
	// FilterKind and Channel identify a candidate rejected by request filters.
	FilterKind dto.ChannelFilterKind
	Channel    *model.Channel
	// NoAvailableChannel marks the "no channel for this group and model"
	// outcome so the distributor can name the claiming task plugin.
	NoAvailableChannel bool
}

// SelectChannelForRequest resolves the channel for one attempt with the rules
// shared by the HTTP distributor and the Responses WebSocket relay: a pinned
// channel wins, then session affinity (first attempt only), then a random
// eligible channel; every candidate must satisfy the request's channel
// filters. The group the channel was chosen from is returned for auto-group
// callers. The caller still applies SetupContextForSelectedChannel.
func SelectChannelForRequest(c *gin.Context, modelName string, retry *RetryParam) (*model.Channel, string, *ChannelSelectError) {
	constraints := GetChannelConstraints(c)
	if pin, found, overridden := constraints.ResolvedPin(); found {
		for _, lost := range overridden {
			logger.LogWarn(c, fmt.Sprintf(
				"channel pin overridden: winning_source=%s winning_channel_id=%d overridden_source=%s overridden_channel_id=%d",
				pin.Source, pin.ChannelId, lost.Source, lost.ChannelId,
			))
		}
		channel, err := model.CacheGetChannel(pin.ChannelId)
		if err != nil {
			return nil, "", pinnedChannelUnavailable(pin, http.StatusBadRequest, i18n.MsgDistributorInvalidChannelId)
		}
		if !channel.IsAvailable() {
			return nil, "", pinnedChannelUnavailable(pin, http.StatusForbidden, i18n.MsgDistributorChannelDisabled)
		}
		if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, constraints.Filters); !ok {
			return nil, "", &ChannelSelectError{
				StatusCode: http.StatusBadRequest, Code: types.ErrorCode(kind), MessageID: i18n.MsgDistributorNoAvailableChannel,
				Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
				FilterKind: kind, Channel: channel,
			}
		}
		return channel, "", nil
	}

	usingGroup := retry.TokenGroup
	var channel *model.Channel
	var selectGroup string
	if retry.GetRetry() == 0 {
		if preferredChannelID, found := GetPreferredChannelByAffinity(c, modelName, usingGroup); found {
			affinityUsable := false
			preferred, err := model.CacheGetChannel(preferredChannelID)
			affinitySatisfied := false
			if err == nil && preferred.IsAvailable() {
				affinitySatisfied, _ = model.ChannelSatisfiesFilters(preferred, modelName, constraints.Filters)
			}
			if affinitySatisfied {
				if usingGroup == "auto" {
					userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
					for _, g := range GetRequestAutoGroups(c, userGroup) {
						if model.IsChannelEnabledForGroupModel(g, modelName, preferred.Id) {
							selectGroup = g
							common.SetContextKey(c, constant.ContextKeyAutoGroup, g)
							channel = preferred
							affinityUsable = true
							MarkChannelAffinityUsed(c, g, preferred.Id)
							break
						}
					}
				} else if model.IsChannelEnabledForGroupModel(usingGroup, modelName, preferred.Id) {
					channel = preferred
					selectGroup = usingGroup
					affinityUsable = true
					MarkChannelAffinityUsed(c, usingGroup, preferred.Id)
				}
			}
			skipRetryAfterAffinityFailure := !affinityUsable && ShouldSkipRetryAfterChannelAffinityFailure(c)
			if !affinityUsable && !ShouldKeepChannelAffinityOnChannelDisabled() {
				ClearCurrentChannelAffinityCache(c)
			}
			if skipRetryAfterAffinityFailure {
				return nil, "", &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, Message: "strict_session_binding_unavailable"}
			}
		}
	}

	if channel == nil {
		var err error
		channel, selectGroup, err = CacheGetRandomSatisfiedChannel(retry)
		if err != nil {
			showGroup := usingGroup
			if usingGroup == "auto" {
				showGroup = fmt.Sprintf("auto(%s)", selectGroup)
			}
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorGetChannelFailed,
				Params: map[string]any{"Group": showGroup, "Model": modelName, "Error": err.Error()},
			}
		}
		if channel == nil {
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorNoAvailableChannel,
				Params: map[string]any{"Group": usingGroup, "Model": modelName}, NoAvailableChannel: true,
			}
		}
	}
	if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, constraints.Filters); !ok {
		return nil, selectGroup, &ChannelSelectError{
			StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorNoAvailableChannel,
			Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
			FilterKind: kind, Channel: channel, NoAvailableChannel: true,
		}
	}
	return channel, selectGroup, nil
}

// Origin-task pins report a fixed code so task polling can tell a retired
// channel from a malformed request.
func pinnedChannelUnavailable(pin dto.ChannelPin, statusCode int, messageID string) *ChannelSelectError {
	if pin.Source == dto.PinSourceOriginTask {
		return &ChannelSelectError{StatusCode: http.StatusBadRequest, Code: "origin_task_channel_disabled", Message: "origin_task_channel_disabled"}
	}
	return &ChannelSelectError{StatusCode: statusCode, MessageID: messageID}
}

// AppendUsedChannel records an attempted channel in the request's channel
// trail, which the retry log and the consume log's admin_info both read.
func AppendUsedChannel(c *gin.Context, channelID int) {
	c.Set("use_channel", append(c.GetStringSlice("use_channel"), fmt.Sprintf("%d", channelID)))
}
