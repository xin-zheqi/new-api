package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpstreamRiskWebSocketRequestObserverRetainsExactClientFrame(t *testing.T) {
	upstreamRiskServiceFixture(t)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/realtime?model=demo", nil)
	c.Request.Header.Set("Authorization", "Bearer original-client-key")
	c.Set("id", 7)
	c.Set("username", "alice")
	c.Set("token_id", 8)
	c.Set("token_name", "realtime")
	c.Set("channel_id", 9)
	c.Set("channel_name", "provider")
	SnapshotUpstreamRiskHeaders(c)
	c.Request.Header.Set("Authorization", "Bearer normalized-key")
	info := &relaycommon.RelayInfo{OriginModelName: "demo", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "mapped"}}
	first := []byte(`{"event_id":"first","type":"session.update","session":{"instructions":"raw first event"}}`)
	second := []byte(`{"event_id":"second","type":"response.create"}`)
	observeFirst := NewUpstreamRiskWebSocketRequestObserver(c, info, first)
	observeSecond := NewUpstreamRiskWebSocketRequestObserver(c, info, second)
	require.NotNil(t, observeFirst)
	require.NotNil(t, observeSecond)
	assert.NotContains(t, c.Keys, upstreamRiskRequestKey, "per-event snapshots must not overwrite shared socket context")
	first[0] = 'X'
	response := []byte(`{"type":"error","error":{"code":"cyber_policy","message":"blocked"}}`)
	observeFirst(response)
	observeSecond(response)
	waitForUpstreamRiskWriters(t)
	rows, total, err := model.ListUpstreamRiskRecords(context.Background(), model.UpstreamRiskFilter{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	var diagnostics []string
	for _, row := range rows {
		assert.True(t, row.CaptureComplete)
		_, compressed, err := model.GetUpstreamRiskRecord(context.Background(), row.ID)
		require.NoError(t, err)
		reader, err := gzip.NewReader(bytes.NewReader(compressed))
		require.NoError(t, err)
		text, err := io.ReadAll(reader)
		require.NoError(t, err)
		require.NoError(t, reader.Close())
		assert.Contains(t, string(text), "Authorization: Bearer original-client-key")
		assert.NotContains(t, string(text), "normalized-key")
		diagnostics = append(diagnostics, string(text))
	}
	firstCount, secondCount := 0, 0
	for _, text := range diagnostics {
		if strings.Contains(text, `"event_id":"first"`) {
			firstCount++
			assert.Contains(t, text, `"instructions":"raw first event"`)
			assert.NotContains(t, text, string(second))
		} else {
			secondCount++
			assert.Contains(t, text, string(second))
			assert.NotContains(t, text, "raw first event")
		}
	}
	assert.Equal(t, 1, firstCount)
	assert.Equal(t, 1, secondCount)
}
