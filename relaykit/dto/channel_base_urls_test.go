package dto

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelBaseURLsValidation(t *testing.T) {
	for _, test := range []struct {
		name     string
		primary  string
		settings ChannelSettings
		valid    bool
	}{
		{name: "legacy provider alias", primary: "glm-coding-plan", valid: true},
		{name: "private targets", primary: "http://10.77.0.1:3000/prefix", settings: ChannelSettings{BaseURLs: []string{"https://[2001:db8::1]:8443/prefix"}}, valid: true},
		{name: "round robin", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example"}, BaseURLStrategy: BaseURLStrategyRoundRobin}, valid: true},
		{name: "latency", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example"}, BaseURLStrategy: BaseURLStrategyLatency}, valid: true},
		{name: "primary required", settings: ChannelSettings{BaseURLs: []string{"https://second.example"}}},
		{name: "empty alternative", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{""}}},
		{name: "duplicate normalized target", primary: "https://FIRST.example/", settings: ChannelSettings{BaseURLs: []string{"https://first.example"}}},
		{name: "credentials", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://user:secret@second.example"}}},
		{name: "query", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example?token=secret"}}},
		{name: "fragment", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example#section"}}},
		{name: "empty fragment", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example#"}}},
		{name: "non HTTP", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"file:///etc/passwd"}}},
		{name: "relative", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"/upstream"}}},
		{name: "invalid port", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example:65536"}}},
		{name: "empty port", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example:"}}},
		{name: "control character", primary: "https://first.example", settings: ChannelSettings{BaseURLs: []string{"https://second.example/\x00"}}},
		{name: "invalid strategy", settings: ChannelSettings{BaseURLStrategy: "fastest"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := test.settings.ValidateBaseURLs(test.primary)
			if test.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
	settings := ChannelSettings{BaseURLStrategy: BaseURLStrategyRandom}
	for index := 1; index < MaxChannelBaseURLs; index++ {
		settings.BaseURLs = append(settings.BaseURLs, fmt.Sprintf("https://entry-%d.example", index))
	}
	require.NoError(t, settings.ValidateBaseURLs("https://primary.example"))
	settings.BaseURLs = append(settings.BaseURLs, "https://overflow.example")
	require.Error(t, settings.ValidateBaseURLs("https://primary.example"))
}

func TestNormalizeChannelBaseURLPreservesPathAndAddress(t *testing.T) {
	for _, test := range []struct{ input, expected string }{
		{" https://UPSTREAM.example/prefix/ ", "https://upstream.example/prefix"},
		{"http://127.0.0.1:3000/", "http://127.0.0.1:3000"},
		{"https://[2001:db8::1]:8443/a%2Fb/", "https://[2001:db8::1]:8443/a%2Fb"},
		{"https://upstream.example/a%2F", "https://upstream.example/a%2F"},
		{"https://upstream.example/a%2F/", "https://upstream.example/a%2F"},
	} {
		actual, err := NormalizeChannelBaseURL(test.input)
		require.NoError(t, err)
		assert.Equal(t, test.expected, actual)
	}
	assert.Equal(t, BaseURLStrategyRandom, (*ChannelSettings)(nil).GetBaseURLStrategy())
	assert.Equal(t, BaseURLStrategyRandom, (&ChannelSettings{}).GetBaseURLStrategy())
}
