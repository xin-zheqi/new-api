package model

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
	"gorm.io/gorm"
)

// SupportsMultipleBaseURLs lists adapters whose upstream requests and task
// follow-ups honor the selected entry point. SDK and absolute-route adapters
// must opt in only after their complete request lifecycle supports pinning.
func (channel *Channel) SupportsMultipleBaseURLs() bool {
	switch channel.Type {
	case constant.ChannelTypeOpenAI, constant.ChannelTypeAnthropic,
		constant.ChannelTypeGemini, constant.ChannelTypeDeepSeek,
		constant.ChannelTypePerplexity, constant.ChannelTypeMistral,
		constant.ChannelTypeXai, constant.ChannelTypeSora, constant.ChannelTypeSub2API,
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
	if common.UnmarshalJsonStr(*channel.Setting, &settings) != nil || len(settings.BaseURLs) == 0 {
		return []string{primary}
	}
	if primary == "" {
		primary = constant.GetChannelBaseURL(channel.Type)
	}
	if settings.ValidateBaseURLs(primary) != nil {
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
	err := DB.WithContext(ctx).Select("id", "type", "status", "base_url", "setting", "other_info").First(channel, "id = ?", id).Error
	return channel, err
}

// Managed IO.NET deployments own their upstream connection settings.
func (channel *Channel) URLStrategyManaged() bool {
	return gjson.Get(channel.OtherInfo, "source").String() == "ionet"
}

// Serialize administrative refreshes with a full cache rebuild. Relay readers
// never take this lock and continue to use their immutable channel snapshot.
var channelConfigReloadMu sync.Mutex

func UpdateChannelURLStrategy(ctx context.Context, id int, strategy string) error {
	switch strategy {
	case dto.BaseURLStrategyRandom, dto.BaseURLStrategyRoundRobin, dto.BaseURLStrategyLatency:
	default:
		return errors.New("invalid URL selection strategy")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	channelConfigReloadMu.Lock()
	defer channelConfigReloadMu.Unlock()
	var config Channel
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id", "type", "base_url", "setting", "other_info").First(&config, id).Error; err != nil {
			return err
		}
		if config.URLStrategyManaged() {
			return errors.New("this channel is managed by IO.NET")
		}
		if len(config.GetBaseURLs()) < 2 {
			return errors.New("channel does not have multiple supported endpoints")
		}
		settings := config.GetSetting()
		if settings.GetBaseURLStrategy() == strategy {
			return nil
		}
		// Patch the existing JSON, including fields unknown to this server version.
		encoded, err := sjson.Set(*config.Setting, "base_url_strategy", strategy)
		if err != nil {
			return err
		}
		config.Setting = &encoded
		return tx.Model(&config).UpdateColumn("setting", encoded).Error
	})
	if err == nil {
		cacheChannelURLStrategy(&config, strategy)
	}
	return err
}

// Notifications carry only an ID. Reading the committed setting on receipt
// prevents a delayed or duplicated notification from rolling a node back.
func ReloadChannelURLStrategy(ctx context.Context, id int) error {
	if !common.MemoryCacheEnabled {
		return nil
	}
	channelConfigReloadMu.Lock()
	defer channelConfigReloadMu.Unlock()
	config, err := GetChannelURLConfig(ctx, id)
	if err != nil {
		return err
	}
	if len(config.GetBaseURLs()) < 2 {
		return nil
	}
	settings := config.GetSetting()
	cacheChannelURLStrategy(config, settings.GetBaseURLStrategy())
	return nil
}

func cacheChannelURLStrategy(config *Channel, strategy string) {
	if !common.MemoryCacheEnabled || config.Setting == nil {
		return
	}
	// Match the channel-status writer's lock order; keep multi-key state and
	// never modify a snapshot already in use by a relay attempt.
	channelStatusLock.Lock()
	defer channelStatusLock.Unlock()
	poll := GetChannelPollingLock(config.Id)
	poll.Lock()
	defer poll.Unlock()
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	current := channelsIDM[config.Id]
	if current == nil || current.Setting == nil || current.Type != config.Type || current.GetBaseURL() != config.GetBaseURL() || *current.Setting == *config.Setting {
		return
	}
	if len(current.GetBaseURLs()) < 2 {
		return
	}
	raw, err := sjson.Set(*current.Setting, "base_url_strategy", strategy)
	if err != nil || raw == *current.Setting {
		return
	}
	updated := *current
	updated.Setting = &raw
	channelsIDM[config.Id] = &updated
}
