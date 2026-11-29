package openai

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRealtimeRiskRequestsAssociateRejectedEventExactly(t *testing.T) {
	var requests realtimeRiskRequests
	first := []byte(`{"event_id":"client-1","type":"session.update","session":{"instructions":"raw"}}`)
	second := []byte(`{"event_id":"client-2","type":"response.create"}`)
	requests.add("client-1", first)
	requests.add("client-2", second)
	first[0] = 'X'
	rejected := []byte(`{"type":"error","event_id":"server-event","error":{"code":"cyber_policy","event_id":"client-1"}}`)
	assert.Equal(t, `{"event_id":"client-1","type":"session.update","session":{"instructions":"raw"}}`, string(requests.takeRejected(rejected)))
	assert.Nil(t, requests.takeRejected(rejected), "a repeated upstream error must not duplicate the record")
	assert.Equal(t, second, requests.takeRejected([]byte(`{"type":"error","error":{"event_id":"client-2"}}`)))
}

func TestRealtimeRiskRequestsDoNotGuessMissingOrAmbiguousIDs(t *testing.T) {
	var requests realtimeRiskRequests
	requests.add("client-1", []byte("first"))
	for _, rejected := range []string{
		`{"type":"error","event_id":"client-1","error":{"code":"cyber_policy"}}`,
		`{"type":"error","error":{"code":"cyber_policy","event_id":"other"}}`,
		`{"type":"response.done","error":{"event_id":"client-1"}}`,
	} {
		assert.Nil(t, requests.takeRejected([]byte(rejected)))
	}
	requests.add("client-1", []byte("reused id"))
	assert.Nil(t, requests.takeRejected([]byte(`{"type":"error","error":{"event_id":"client-1"}}`)))
}

func TestRealtimeRiskRequestsBoundPendingMemory(t *testing.T) {
	var requests realtimeRiskRequests
	requests.add("oversized", []byte(strings.Repeat("x", realtimeRiskMaxPendingBytes+1)))
	assert.Nil(t, requests.takeRejected([]byte(`{"type":"error","error":{"event_id":"oversized"}}`)))
	requests.add("old", []byte(strings.Repeat("a", realtimeRiskMaxPendingBytes)))
	requests.add("new", []byte("current event"))
	assert.Nil(t, requests.takeRejected([]byte(`{"type":"error","error":{"event_id":"old"}}`)))
	require.Equal(t, "current event", string(requests.takeRejected([]byte(`{"type":"error","error":{"event_id":"new"}}`))))
}
