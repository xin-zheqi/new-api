package controller

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestResponsesWebSocketRecordsCyberPolicyPerTurn(t *testing.T) {
	fixture := newResponsesWSBillingTest(t, `tier("request", 2000)`, func(ws *websocket.Conn, _ *http.Request) {
		for turn := 0; turn < 2; turn++ {
			if _, _, err := ws.ReadMessage(); !assert.NoError(t, err) {
				return
			}
			// An event from another stream must not be attached to this turn.
			if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"error","stream_id":"unrelated","code":"cyber_policy","message":"another stream"}`)); !assert.NoError(t, err) {
				return
			}
			payload := `{"type":"error","code":"cyber_policy","message":"blocked first turn"}`
			if turn == 1 {
				payload = `{"type":"response.failed","response":{"id":"risk-second","status":"failed","error":{"code":"cyber_policy","message":"blocked second turn"}}}`
			}
			if err := ws.WriteMessage(websocket.TextMessage, []byte(payload)); !assert.NoError(t, err) {
				return
			}
		}
	})
	previous := common.IsUpstreamRiskRecordingEnabled()
	common.SetUpstreamRiskRecordingEnabled(true)
	t.Cleanup(func() { common.SetUpstreamRiskRecordingEnabled(previous) })
	require.NoError(t, model.DB.AutoMigrate(&model.UpstreamRiskRecord{}, &model.UpstreamRiskPayload{}))

	requests := []string{
		`{"type":"response.create","model":"ws-billing","input":"first diagnostic request body"}`,
		`{"type":"response.create","response":{"model":"ws-billing","input":"second diagnostic request body"}}`,
	}
	for index, payload := range requests {
		require.NoError(t, fixture.client.WriteMessage(websocket.TextMessage, []byte(payload)))
		assert.Equal(t, "unrelated", readResponsesWSTestEvent(t, fixture.client)["stream_id"])
		event := readResponsesWSTestEvent(t, fixture.client)
		if index == 0 {
			assert.Equal(t, "error", event["type"])
		} else {
			assert.Equal(t, "response.failed", event["type"])
		}
	}

	var rows []model.UpstreamRiskRecord
	require.Eventually(t, func() bool {
		return model.DB.Where("request_id IN ?", []string{"responses-ws-billing-ws-0", "responses-ws-billing-ws-1"}).Order("request_id").Find(&rows).Error == nil && len(rows) == 2
	}, 3*time.Second, 10*time.Millisecond)
	fixture.closeAndWait(t)
	require.Len(t, rows, 2)
	for index, row := range rows {
		assert.Equal(t, "ws-billing", row.ModelName)
		assert.Equal(t, "cyber_policy", row.ErrorCode)
		assert.Equal(t, fixture.user.Id, row.UserID)
		assert.Equal(t, fixture.token.Id, row.TokenID)
		assert.Equal(t, fixture.channel.Id, row.ChannelID)
		assert.True(t, row.CaptureComplete)
		_, compressed, err := model.GetUpstreamRiskRecord(context.Background(), row.ID)
		require.NoError(t, err)
		reader, err := gzip.NewReader(bytes.NewReader(compressed))
		require.NoError(t, err)
		content, err := io.ReadAll(reader)
		require.NoError(t, err)
		require.NoError(t, reader.Close())
		text := string(content)
		assert.Contains(t, text, requests[index])
		assert.Contains(t, text, "Authorization: Bearer sk-"+fixture.token.Key)
		assert.NotContains(t, text, "another stream")
		if index == 0 {
			assert.Contains(t, text, "first diagnostic request body")
			assert.Contains(t, text, "blocked first turn")
			assert.NotContains(t, text, "second diagnostic request body")
		} else {
			assert.Contains(t, text, "second diagnostic request body")
			assert.Contains(t, text, "blocked second turn")
			assert.NotContains(t, text, "first diagnostic request body")
		}
	}
}
