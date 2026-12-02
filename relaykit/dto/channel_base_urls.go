package dto

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"unicode"
)

const (
	BaseURLStrategyRandom     = "random"
	BaseURLStrategyRoundRobin = "round_robin"
	BaseURLStrategyLatency    = "latency"
	MaxChannelBaseURLs        = 16
	MaxChannelBaseURLLength   = 2048
)

// NormalizeChannelBaseURL is shared by saved configuration and endpoint
// identity checks. It does not resolve DNS or prohibit private admin targets.
func NormalizeChannelBaseURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > MaxChannelBaseURLLength || strings.ContainsFunc(raw, unicode.IsControl) {
		return "", fmt.Errorf("base URL must contain 1-%d characters without control characters", MaxChannelBaseURLLength)
	}
	if strings.ContainsRune(raw, '#') {
		return "", fmt.Errorf("base URL must not contain credentials, a query, or a fragment")
	}
	// Trim literal separators before parsing. Trimming the decoded Path would
	// accidentally change a meaningful escaped trailing slash such as %2F.
	raw = strings.TrimRight(raw, "/")
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("invalid base URL")
	}
	if (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.Opaque != "" {
		return "", fmt.Errorf("base URL must be an absolute HTTP or HTTPS URL")
	}
	if parsed.User != nil || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.RawFragment != "" {
		return "", fmt.Errorf("base URL must not contain credentials, a query, or a fragment")
	}
	if strings.ContainsAny(parsed.Host, " \\?#") {
		return "", fmt.Errorf("invalid base URL host")
	}
	if port := parsed.Port(); port != "" {
		number, err := strconv.Atoi(port)
		if err != nil || number < 1 || number > 65535 {
			return "", fmt.Errorf("base URL port must be between 1 and 65535")
		}
	} else if strings.HasSuffix(parsed.Host, ":") {
		return "", fmt.Errorf("base URL port is empty")
	}
	parsed.Host = strings.ToLower(parsed.Host)
	return parsed.String(), nil
}

func (s *ChannelSettings) GetBaseURLStrategy() string {
	if s == nil || s.BaseURLStrategy == "" {
		return BaseURLStrategyRandom
	}
	return s.BaseURLStrategy
}

// ValidateBaseURLs only validates a primary URL when alternative URLs are
// configured, so existing provider-specific single-URL behavior stays intact.
func (s *ChannelSettings) ValidateBaseURLs(primary string) error {
	if s == nil {
		return nil
	}
	switch s.BaseURLStrategy {
	case "", BaseURLStrategyRandom, BaseURLStrategyRoundRobin, BaseURLStrategyLatency:
	default:
		return fmt.Errorf("invalid base_url_strategy: %s", s.BaseURLStrategy)
	}
	if len(s.BaseURLs) == 0 {
		return nil
	}
	if len(s.BaseURLs) >= MaxChannelBaseURLs {
		return fmt.Errorf("a channel must not exceed %d base URLs", MaxChannelBaseURLs)
	}
	seen := make(map[string]struct{}, len(s.BaseURLs)+1)
	for index, raw := range append([]string{primary}, s.BaseURLs...) {
		normalized, err := NormalizeChannelBaseURL(raw)
		if err != nil {
			return fmt.Errorf("base URL %d: %w", index+1, err)
		}
		if _, exists := seen[normalized]; exists {
			return fmt.Errorf("base URL %d duplicates another entry", index+1)
		}
		seen[normalized] = struct{}{}
	}
	return nil
}
