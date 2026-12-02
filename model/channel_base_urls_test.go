package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelBaseURLsPreserveSingleURLAndValidateAlternatives(t *testing.T) {
	legacyURL := "https://upstream.example/prefix/"
	channel := Channel{Type: constant.ChannelTypeOpenAI, BaseURL: &legacyURL}
	assert.Equal(t, []string{legacyURL}, channel.GetBaseURLs())
	assert.Equal(t, legacyURL, channel.GetBaseURL())
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://SECOND.example/prefix/"}, BaseURLStrategy: dto.BaseURLStrategyLatency})
	require.NoError(t, channel.ValidateSettings())
	assert.Equal(t, []string{"https://upstream.example/prefix", "https://second.example/prefix"}, channel.GetBaseURLs())
	assert.True(t, channel.ContainsBaseURL("https://second.example/prefix/"))
	assert.False(t, channel.ContainsBaseURL("https://different.example/prefix"))
	assert.Equal(t, legacyURL, channel.GetBaseURL(), "reading alternatives must never select or mutate the primary")
	channel.Type = constant.ChannelTypeAws
	require.Error(t, channel.ValidateSettings())
	assert.Equal(t, []string{legacyURL}, channel.GetBaseURLs())
	channel.Type = constant.ChannelTypeOpenAI
	channel.Setting = common.GetPointer("{broken JSON")
	assert.Equal(t, []string{legacyURL}, channel.GetBaseURLs())
	assert.Equal(t, "{broken JSON", *channel.Setting, "a pure routing lookup must not repair or write settings")
}

func TestChannelBaseURLsUseProviderDefault(t *testing.T) {
	channel := Channel{Type: constant.ChannelTypeOpenAI, BaseURL: common.GetPointer("")}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://alternative.example"}})
	require.NoError(t, channel.ValidateSettings())
	assert.Equal(t, []string{constant.GetChannelBaseURL(channel.Type), "https://alternative.example"}, channel.GetBaseURLs())
}
