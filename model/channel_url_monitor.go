package model

import (
	"context"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// CachedMultiURLChannels copies only routing configuration under the cache
// lock. Monitoring an ordinary cached deployment needs no extra SQL polling.
func CachedMultiURLChannels() []*Channel {
	// Multi-key status updates can mutate the cached channel in place while
	// holding channelStatusLock. Match their status -> sync lock order before
	// reading Status, without changing the existing cache writer paths.
	channelStatusLock.Lock()
	defer channelStatusLock.Unlock()
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()
	var channels []*Channel
	for _, channel := range channelsIDM {
		if channel.Status != common.ChannelStatusEnabled || channel.Setting == nil || !strings.Contains(*channel.Setting, `"base_urls"`) {
			continue
		}
		channels = append(channels, &Channel{Id: channel.Id, Type: channel.Type, Status: channel.Status, BaseURL: channel.BaseURL, Setting: channel.Setting})
	}
	return channels
}

// LoadMultiURLChannels supplies bounded configuration pages for each node's
// background reachability monitor. Credentials and unrelated channel data are
// never loaded. The existing TEXT setting column needs no schema migration.
func LoadMultiURLChannels(afterID, limit int) ([]*Channel, error) {
	if limit < 1 || limit > 200 {
		limit = 200
	}
	var channels []*Channel
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := DB.WithContext(ctx).Select("id", "type", "base_url", "setting", "status").
		Where("id > ? AND status = ? AND setting LIKE ?", afterID, common.ChannelStatusEnabled, `%"base_urls"%`).
		Order("id ASC").Limit(limit).Find(&channels).Error
	return channels, err
}
