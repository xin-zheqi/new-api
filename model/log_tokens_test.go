package model

import (
	"math"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNormalizedLogTotalTokens(t *testing.T) {
	tests := []struct {
		name       string
		prompt     int
		completion int
		other      string
		want       int64
	}{
		{name: "plain input and output", prompt: 200, completion: 30, want: 230},
		{name: "openai cache already included in input", prompt: 200, completion: 30, other: `{"cache_tokens":150,"cache_write_tokens":10}`, want: 230},
		{name: "anthropic reads and writes separate", prompt: 20, completion: 30, other: `{"usage_semantic":"anthropic","cache_tokens":150,"cache_creation_tokens":10}`, want: 210},
		{name: "legacy claude metadata", prompt: 20, completion: 30, other: `{"claude":true,"cache_tokens":150,"cache_creation_tokens":10}`, want: 210},
		{name: "explicit non-anthropic semantic overrides legacy flag", prompt: 200, completion: 30, other: `{"usage_semantic":"openai","claude":true,"cache_tokens":150}`, want: 230},
		{name: "split writes do not also add aggregate", prompt: 20, completion: 30, other: `{"claude":true,"cache_creation_tokens":12,"cache_creation_tokens_5m":5,"cache_creation_tokens_1h":7}`, want: 62},
		{name: "aggregate preserves writes outside partial split counters", prompt: 20, completion: 30, other: `{"claude":true,"cache_creation_tokens":20,"cache_creation_tokens_5m":5,"cache_creation_tokens_1h":7}`, want: 70},
		{name: "normalized write total wins", prompt: 20, completion: 30, other: `{"claude":true,"cache_write_tokens":12,"cache_creation_tokens":12,"cache_creation_tokens_5m":5,"cache_creation_tokens_1h":7}`, want: 62},
		{name: "normalized input wins over separate caches", prompt: 20, completion: 30, other: `{"input_tokens_total":180,"claude":true,"cache_tokens":150,"cache_write_tokens":10}`, want: 210},
		{name: "zero normalized input is explicit", prompt: 20, completion: 30, other: `{"input_tokens_total":0,"cache_tokens":150}`, want: 30},
		{name: "negative counters ignored", prompt: -20, completion: 30, other: `{"claude":true,"cache_tokens":-150,"cache_write_tokens":-10}`, want: 30},
		{name: "invalid normalized input falls back", prompt: 20, completion: 30, other: `{"input_tokens_total":-1,"claude":true,"cache_tokens":150}`, want: 200},
		{name: "malformed metadata retains numeric counters", prompt: 20, completion: 30, other: `{"input_tokens_total":`, want: 50},
		{name: "wrong metadata type retains numeric counters", prompt: 20, completion: 30, other: `{"cache_tokens":"wrong","claude":true}`, want: 50},
		{name: "oversized metadata retains numeric counters", prompt: 20, completion: 30, other: `{"input_tokens_total":9223372036854775808}`, want: 50},
		{name: "sum cannot overflow negative", prompt: 20, completion: 30, other: `{"input_tokens_total":9223372036854775807}`, want: math.MaxInt64},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, normalizedLogTotalTokens(test.prompt, test.completion, test.other))
		})
	}
}
