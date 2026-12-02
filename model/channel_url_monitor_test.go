package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCachedMultiURLChannelsReturnsRoutingSnapshot(t *testing.T) {
	settings := `{"base_urls":["https://second.example"],"base_url_strategy":"round_robin"}`
	enabled := &Channel{
		Id: 1, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled,
		BaseURL: common.GetPointer("https://first.example"), Setting: &settings,
		Key: "private-key", Name: "private-name", OtherSettings: `{"rpm_limit":120}`,
		Keys:        []string{"private-key"},
		ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}},
	}
	disabled := &Channel{Id: 2, Type: enabled.Type, Status: common.ChannelStatusManuallyDisabled, BaseURL: enabled.BaseURL, Setting: enabled.Setting}
	single := &Channel{Id: 3, Type: enabled.Type, Status: common.ChannelStatusEnabled, BaseURL: enabled.BaseURL, Setting: common.GetPointer(`{"http_protocol":"http1"}`)}
	defaultURL := &Channel{Id: 4, Type: enabled.Type, Status: common.ChannelStatusEnabled}
	channelStatusLock.Lock()
	channelSyncLock.Lock()
	previous := channelsIDM
	channelsIDM = map[int]*Channel{1: enabled, 2: disabled, 3: single, 4: defaultURL}
	channelSyncLock.Unlock()
	channelStatusLock.Unlock()
	t.Cleanup(func() {
		channelStatusLock.Lock()
		defer channelStatusLock.Unlock()
		channelSyncLock.Lock()
		defer channelSyncLock.Unlock()
		channelsIDM = previous
	})

	snapshots := CachedMultiURLChannels()
	require.Len(t, snapshots, 1)
	snapshot := snapshots[0]
	assert.NotSame(t, enabled, snapshot)
	assert.Equal(t, enabled.Id, snapshot.Id)
	assert.Equal(t, enabled.Type, snapshot.Type)
	assert.Equal(t, common.ChannelStatusEnabled, snapshot.Status)
	assert.Equal(t, []string{"https://first.example", "https://second.example"}, snapshot.GetBaseURLs())
	assert.Empty(t, snapshot.Key)
	assert.Empty(t, snapshot.Name)
	assert.Empty(t, snapshot.OtherSettings)
	assert.Nil(t, snapshot.Keys)
	assert.Equal(t, ChannelInfo{}, snapshot.ChannelInfo, "routing snapshots must not share mutable multi-key state")

	// Consumers may replace their snapshot's fields without modifying the
	// serving cache, including its credentials and operational state.
	snapshot.Status = common.ChannelStatusManuallyDisabled
	snapshot.Setting = common.GetPointer(`{}`)
	snapshot.BaseURL = common.GetPointer("https://changed.example")
	assert.Equal(t, common.ChannelStatusEnabled, enabled.Status)
	assert.Equal(t, settings, *enabled.Setting)
	assert.Equal(t, "https://first.example", *enabled.BaseURL)
	assert.Equal(t, "private-key", enabled.Key)
	assert.Equal(t, []string{"private-key"}, enabled.Keys)
	assert.Equal(t, map[int]int{1: common.ChannelStatusAutoDisabled}, enabled.ChannelInfo.MultiKeyStatusList)
}
