package model

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// SupportsMultipleBaseURLs lists adapters whose upstream requests and task
// follow-ups honor the selected entry point. SDK and absolute-route adapters
// must opt in only after their complete request lifecycle supports pinning.
func (channel *Channel) SupportsMultipleBaseURLs() bool {
	switch channel.Type {
	case constant.ChannelTypeOpenAI, constant.ChannelTypeAnthropic,
		constant.ChannelTypeGemini, constant.ChannelTypeDeepSeek,
		constant.ChannelTypeSora, constant.ChannelTypeSub2API,
		constant.ChannelTypeNewAPI:
		return true
	default:
		return false
	}
}

// GetBaseURLs is a pure configuration lookup. Selection belongs to the relay
// attempt, never to GetBaseURL, since adapters may read that value repeatedly.
func (channel *Channel) GetBaseURLs() []string {
	primary := channel.GetBaseURL()
	if channel.Setting == nil || *channel.Setting == "" || !channel.SupportsMultipleBaseURLs() {
		return []string{primary}
	}
	var settings dto.ChannelSettings
	if common.UnmarshalJsonStr(*channel.Setting, &settings) != nil || len(settings.BaseURLs) == 0 || settings.ValidateBaseURLs(primary) != nil {
		return []string{primary}
	}
	urls := make([]string, 0, len(settings.BaseURLs)+1)
	for _, raw := range append([]string{primary}, settings.BaseURLs...) {
		normalized, _ := dto.NormalizeChannelBaseURL(raw) // validated above
		urls = append(urls, normalized)
	}
	return urls
}

// ContainsBaseURL checks pinned streams/tasks against the current saved set.
func (channel *Channel) ContainsBaseURL(baseURL string) bool {
	normalized, err := dto.NormalizeChannelBaseURL(baseURL)
	for _, configured := range channel.GetBaseURLs() {
		if configured == baseURL {
			return true
		}
		if err == nil {
			configuredNormalized, configuredErr := dto.NormalizeChannelBaseURL(configured)
			if configuredErr == nil && configuredNormalized == normalized {
				return true
			}
		}
	}
	return false
}

// GetChannelURLConfig intentionally excludes credentials and unrelated channel
// payloads. Administrative status reads need only saved routing configuration.
func GetChannelURLConfig(ctx context.Context, id int) (*Channel, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	channel := &Channel{}
	err := DB.WithContext(ctx).Select("id", "type", "status", "base_url", "setting").First(channel, "id = ?", id).Error
	return channel, err
}
