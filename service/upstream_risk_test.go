package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestPrepareUpstreamRiskRequestUsesIndependentReplayReader(t *testing.T) {
	previous := common.IsUpstreamRiskRecordingEnabled()
	common.SetUpstreamRiskRecordingEnabled(true)
	t.Cleanup(func() { common.SetUpstreamRiskRecordingEnabled(previous) })

	bodyText := `{"model":"demo","input":"original"}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses?trace=raw", strings.NewReader(bodyText))
	c.Request.Header.Set("X-Raw-Header", "kept")
	storage, err := common.GetBodyStorage(c)
	require.NoError(t, err)
	defer common.CleanupBodyStorage(c)

	cleanup := PrepareUpstreamRiskRequest(c)
	defer cleanup()
	requestValue, exists := c.Get(upstreamRiskRequestKey)
	require.True(t, exists)
	snapshot := requestValue.(*upstreamRiskRequest)
	require.Equal(t, int64(len(bodyText)), snapshot.Bytes)
	assert.Equal(t, "kept", snapshot.Headers.Get("X-Raw-Header"))

	first, err := io.ReadAll(snapshot.Body)
	require.NoError(t, err)
	assert.JSONEq(t, bodyText, string(first))
	require.NoError(t, snapshot.Body.Close())
	relayBody, err := io.ReadAll(c.Request.Body)
	require.NoError(t, err)
	assert.Equal(t, bodyText, string(relayBody))

	replay, err := storage.NewReader()
	require.NoError(t, err)
	second, err := io.ReadAll(replay)
	require.NoError(t, err)
	require.NoError(t, replay.Close())
	assert.Equal(t, string(first), string(second))
}

func TestPrepareUpstreamRiskRequestDisabledDoesNotReadBody(t *testing.T) {
	previous := common.IsUpstreamRiskRecordingEnabled()
	common.SetUpstreamRiskRecordingEnabled(false)
	t.Cleanup(func() { common.SetUpstreamRiskRecordingEnabled(previous) })

	body := &countingReadCloser{Reader: strings.NewReader("must remain unread")}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", body)
	cleanup := PrepareUpstreamRiskRequest(c)
	cleanup()
	assert.Zero(t, body.reads)
	assert.Nil(t, c.Keys)
}

func TestWriteUpstreamRiskTXTKeepsRawDiagnosticContent(t *testing.T) {
	row := model.UpstreamRiskRecord{ID: 42, CreatedAt: 1700000000, RequestID: "req-42", UserID: 7, Username: "alice", TokenID: 8, TokenName: "integration", ChannelID: 9, ChannelName: "provider", ModelName: "demo", UpstreamModelName: "provider-demo", Group: "default", StatusCode: 403, CaptureComplete: true}
	request := upstreamRiskRequest{Method: http.MethodPost, URI: "/v1/responses?key=client-value", Protocol: "HTTP/1.1", Host: "api.example", Remote: "192.0.2.1", Headers: http.Header{"Authorization": {"Bearer client-secret"}, "X-Trace": {"raw"}}}
	var output bytes.Buffer
	err := writeUpstreamRiskTXT(&output, row, &request, []byte(`{"input":"raw client body"}`), http.Header{"X-Upstream": {"raw-response"}}, []byte(`{"error":{"code":"cyber_policy","message":"blocked"}}`), "")
	require.NoError(t, err)
	text := output.String()
	assert.Contains(t, text, "Authorization: Bearer client-secret")
	assert.Contains(t, text, "raw client body")
	assert.Contains(t, text, "X-Upstream: raw-response")
	assert.Contains(t, text, "cyber_policy")
}

func TestUpstreamRiskBodyForwardsResponseBytesUnchanged(t *testing.T) {
	const response = `{"output":"ordinary successful response"}`
	body := &upstreamRiskBody{ReadCloser: io.NopCloser(strings.NewReader(response)), observation: &upstreamRiskObservation{}}
	forwarded, err := io.ReadAll(body)
	require.NoError(t, err)
	assert.Equal(t, response, string(forwarded))
}

func TestUpstreamRiskRequestMetadataUsesRelayInfo(t *testing.T) {
	previous := common.IsUpstreamRiskRecordingEnabled()
	common.SetUpstreamRiskRecordingEnabled(true)
	t.Cleanup(func() { common.SetUpstreamRiskRecordingEnabled(previous) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader("{}"))
	storage, err := common.GetBodyStorage(c)
	require.NoError(t, err)
	defer common.CleanupBodyStorage(c)
	cleanup := PrepareUpstreamRiskRequest(c)
	defer cleanup()
	info := &relaycommon.RelayInfo{OriginModelName: "requested", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "mapped"}}
	observation := newUpstreamRiskObservation(c, info, 403, http.Header{})
	require.NotNil(t, observation)
	assert.Equal(t, "requested", observation.Row.ModelName)
	assert.Equal(t, "mapped", observation.Row.UpstreamModelName)
	assert.Equal(t, int64(2), storage.Size())
}

func TestUpstreamRiskResponseRecordsOriginalRequestWithoutChangingForwardedBytes(t *testing.T) {
	tests := []struct {
		name, contentType, response, captured string
		status                                int
	}{
		{name: "JSON error for a stream request", contentType: "application/json", status: 403, response: `{"error":{"code":"cyber_policy","message":"blocked"}}`, captured: `{"error":{"code":"cyber_policy","message":"blocked"}}`},
		{name: "escaped JSON error code", contentType: "application/json", status: 403, response: `{"error":{"code":"\u0063yber_policy","message":"blocked"}}`, captured: `{"error":{"code":"\u0063yber_policy","message":"blocked"}}`},
		{name: "SSE split across reads", contentType: "text/event-stream", status: 200, response: "event: error\r\ndata: {\"error\":{\"code\":\"cyber_policy\",\"message\":\"blocked\"}}\r\n\r\ndata: [DONE]\r\n\r\n", captured: `{"error":{"code":"cyber_policy","message":"blocked"}}`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstreamRiskServiceFixture(t)
			const original = `{"model":"requested","input":"original client content","stream":true}`
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses?trace=original", strings.NewReader(original))
			c.Request.Header.Set("Authorization", "Bearer original-client-key")
			SnapshotUpstreamRiskHeaders(c)
			c.Request.Header.Set("Authorization", "Bearer normalized")
			c.Set("id", 7)
			c.Set("username", "alice")
			c.Set("token_id", 8)
			c.Set("token_name", "integration")
			c.Set("channel_id", 9)
			c.Set("channel_name", "provider")
			c.Set(common.RequestIdKey, "request-original")
			defer common.CleanupBodyStorage(c)
			cleanup := PrepareUpstreamRiskRequest(c)
			defer cleanup()
			// Authentication and provider conversion can mutate the live request.
			// The diagnostic must still preserve the client request captured above.
			c.Request.Header.Set("Authorization", "Bearer normalized")
			c.Request.Body = io.NopCloser(strings.NewReader(`{"input":"provider-converted"}`))
			info := &relaycommon.RelayInfo{IsStream: true, OriginModelName: "requested", UsingGroup: "default", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "mapped"}}
			response := &http.Response{StatusCode: test.status, Header: http.Header{"Content-Type": {test.contentType}, "X-Upstream": {"response-header"}}, Body: io.NopCloser(strings.NewReader(test.response))}
			ObserveUpstreamRiskResponse(c, info, response)
			var forwarded bytes.Buffer
			_, err := io.CopyBuffer(struct{ io.Writer }{&forwarded}, response.Body, make([]byte, 3))
			require.NoError(t, err)
			require.NoError(t, response.Body.Close())
			assert.Equal(t, test.response, forwarded.String())
			waitForUpstreamRiskWriters(t)
			rows, count, err := model.ListUpstreamRiskRecords(context.Background(), model.UpstreamRiskFilter{Page: 1, PageSize: 10})
			require.NoError(t, err)
			require.EqualValues(t, 1, count)
			require.Len(t, rows, 1)
			row, compressed, err := model.GetUpstreamRiskRecord(context.Background(), rows[0].ID)
			require.NoError(t, err)
			assert.Equal(t, "alice", row.Username)
			assert.Equal(t, "integration", row.TokenName)
			assert.Equal(t, "provider", row.ChannelName)
			assert.Equal(t, "requested", row.ModelName)
			assert.Equal(t, "mapped", row.UpstreamModelName)
			assert.Equal(t, test.status, row.StatusCode)
			assert.Equal(t, "blocked", row.ErrorMessage)
			assert.EqualValues(t, len(original), row.RequestBytes)
			assert.True(t, row.CaptureComplete)
			decoded, err := gzip.NewReader(bytes.NewReader(compressed))
			require.NoError(t, err)
			txt, err := io.ReadAll(decoded)
			require.NoError(t, err)
			require.NoError(t, decoded.Close())
			assert.Contains(t, string(txt), original)
			assert.Contains(t, string(txt), "Authorization: Bearer original-client-key")
			assert.Contains(t, string(txt), "POST /v1/responses?trace=original HTTP/1.1")
			assert.Contains(t, string(txt), test.captured)
			assert.Contains(t, string(txt), "X-Upstream: response-header")
			assert.NotContains(t, string(txt), "provider-converted")
			assert.NotContains(t, string(txt), "Bearer normalized")
		})
	}
}

func TestUpstreamRiskRetryRecordsShareOriginalRequestSnapshot(t *testing.T) {
	upstreamRiskServiceFixture(t)
	const original = `{"model":"requested","input":"one client payload"}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(original))
	c.Request.Header.Set("Authorization", "Bearer original-client-key")
	c.Set("id", 7)
	c.Set("username", "alice")
	c.Set("token_id", 8)
	c.Set("token_name", "integration")
	c.Set("channel_id", 9)
	c.Set("channel_name", "provider")
	SnapshotUpstreamRiskHeaders(c)
	defer common.CleanupBodyStorage(c)
	cleanup := PrepareUpstreamRiskRequest(c)
	defer cleanup()
	requestValue, ok := c.Get(upstreamRiskRequestKey)
	require.True(t, ok)
	request := requestValue.(*upstreamRiskRequest)
	gate := make(chan struct{})
	defer func() {
		select {
		case <-gate:
		default:
			close(gate)
		}
	}()
	readStarted := make(chan struct{})
	request.Body = &gatedRiskReader{ReadCloser: request.Body, gate: gate, started: readStarted}
	info := &relaycommon.RelayInfo{OriginModelName: "requested", ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "mapped"}}
	for _, responsePayload := range []string{
		`{"error":{"code":"cyber_policy","message":"first"}}`,
		`{"error":{"code":"cyber_policy","message":"second"}}`,
	} {
		response := &http.Response{StatusCode: 403, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(responsePayload))}
		ObserveUpstreamRiskResponse(c, info, response)
		_, err := io.Copy(io.Discard, response.Body)
		require.NoError(t, err)
		require.NoError(t, response.Body.Close())
	}
	select {
	case <-readStarted:
	case <-time.After(10 * time.Second):
		t.Fatal("asynchronous request capture did not start")
	}
	// The handler can finish and unlink its request storage while the recorder
	// still owns the independent reader. Neither cleanup may close that reader.
	cleanup()
	common.CleanupBodyStorage(c)
	close(gate)
	waitForUpstreamRiskWriters(t)
	rows, total, err := model.ListUpstreamRiskRecords(context.Background(), model.UpstreamRiskFilter{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, rows, 2)
	for _, row := range rows {
		require.EqualValues(t, len(original), row.RequestBytes)
		_, compressed, err := model.GetUpstreamRiskRecord(context.Background(), row.ID)
		require.NoError(t, err)
		decoded, err := gzip.NewReader(bytes.NewReader(compressed))
		require.NoError(t, err)
		txt, err := io.ReadAll(decoded)
		require.NoError(t, err)
		require.NoError(t, decoded.Close())
		assert.Contains(t, string(txt), original)
		assert.Contains(t, string(txt), "Authorization: Bearer original-client-key")
	}
}

type gatedRiskReader struct {
	io.ReadCloser
	gate    <-chan struct{}
	started chan<- struct{}
	once    sync.Once
	closed  atomic.Bool
}

func (reader *gatedRiskReader) Read(buffer []byte) (int, error) {
	reader.once.Do(func() { close(reader.started) })
	<-reader.gate
	if reader.closed.Load() {
		return 0, io.ErrClosedPipe
	}
	return reader.ReadCloser.Read(buffer)
}

func (reader *gatedRiskReader) Close() error {
	reader.closed.Store(true)
	return reader.ReadCloser.Close()
}

func upstreamRiskServiceFixture(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "upstream-risk.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.UpstreamRiskRecord{}, &model.UpstreamRiskPayload{}))
	previousDB := model.DB
	previousSetting := common.IsUpstreamRiskRecordingEnabled()
	model.DB = db
	common.SetUpstreamRiskRecordingEnabled(true)
	t.Cleanup(func() {
		waitForUpstreamRiskWriters(t)
		model.DB = previousDB
		common.SetUpstreamRiskRecordingEnabled(previousSetting)
		_ = sqlDB.Close()
	})
}

// Occupying every bounded writer slot synchronizes with goroutine completion;
// tests do not rely on sleeps or polling for asynchronous SQL writes.
func waitForUpstreamRiskWriters(t *testing.T) {
	t.Helper()
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	acquired := 0
	defer func() {
		for acquired > 0 {
			<-upstreamRiskWriters
			acquired--
		}
	}()
	for acquired < cap(upstreamRiskWriters) {
		select {
		case upstreamRiskWriters <- struct{}{}:
			acquired++
		case <-timer.C:
			t.Fatal("upstream risk writer did not finish")
		}
	}
}

type countingReadCloser struct {
	io.Reader
	reads int
}

func (r *countingReadCloser) Read(p []byte) (int, error) {
	r.reads++
	return r.Reader.Read(p)
}

func (r *countingReadCloser) Close() error { return nil }
