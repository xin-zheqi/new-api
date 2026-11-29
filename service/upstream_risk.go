package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

const upstreamRiskHeadersKey = "upstream_risk_original_headers"
const upstreamRiskRequestKey = "upstream_risk_original_request"
const upstreamRiskMaxResponseBytes = 2 << 20
const upstreamRiskMaxRequestBytes = 128 << 20

var upstreamRiskCode = []byte("cyber_policy")

type upstreamRiskHTTPContextKey struct{}

type upstreamRiskHTTPMetadata struct {
	Method, URI, Protocol, Host string
	Headers                     http.Header
}

// Two bounded writers keep compression and SQL off the relay response path.
// A saturated recorder skips diagnostics rather than delaying live API traffic.
var upstreamRiskWriters = make(chan struct{}, 2)
var upstreamRiskDropped atomic.Uint64
var upstreamRiskFailed atomic.Uint64

func UpstreamRiskRecorderStats() map[string]uint64 {
	return map[string]uint64{"dropped": upstreamRiskDropped.Load(), "failed": upstreamRiskFailed.Load()}
}

// SnapshotUpstreamRiskHeaders runs before token auth can normalize client headers.
// Disabled recording does not copy headers or read the request body.
func SnapshotUpstreamRiskHeaders(c *gin.Context) {
	if common.IsUpstreamRiskRecordingEnabled() && c.Request != nil {
		metadata, ok := c.Request.Context().Value(upstreamRiskHTTPContextKey{}).(*upstreamRiskHTTPMetadata)
		if !ok {
			metadata = &upstreamRiskHTTPMetadata{Method: c.Request.Method, URI: c.Request.URL.RequestURI(), Protocol: c.Request.Proto, Host: c.Request.Host, Headers: c.Request.Header.Clone()}
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), upstreamRiskHTTPContextKey{}, metadata))
		}
		c.Set(upstreamRiskHeadersKey, metadata.Headers)
	}
	c.Next()
}

type upstreamRiskRequest struct {
	Method, URI, Protocol, Host, Remote string
	Headers                             http.Header
	Body                                io.ReadCloser
	Bytes                               int64
	mu                                  sync.Mutex
	captured                            bool
	captureReady                        chan struct{}
	raw                                 []byte
	readErr                             error
	truncated                           bool
}

// PrepareUpstreamRiskRequest retains an independent replay reader before content
// auditing or provider conversion. It neither copies nor parses successful bodies.
func PrepareUpstreamRiskRequest(c *gin.Context) func() {
	if !common.IsUpstreamRiskRecordingEnabled() || c == nil || c.Request == nil {
		return func() {}
	}
	request := &upstreamRiskRequest{Method: c.Request.Method, URI: c.Request.URL.RequestURI(), Protocol: c.Request.Proto, Host: c.Request.Host, Remote: common.GetClientIP(c)}
	if metadata, ok := c.Request.Context().Value(upstreamRiskHTTPContextKey{}).(*upstreamRiskHTTPMetadata); ok {
		request.Method, request.URI, request.Protocol, request.Host = metadata.Method, metadata.URI, metadata.Protocol, metadata.Host
		request.Headers = metadata.Headers
	}
	if headers, ok := c.Get(upstreamRiskHeadersKey); ok {
		request.Headers, _ = headers.(http.Header)
	}
	if request.Headers == nil {
		request.Headers = c.Request.Header.Clone()
	}
	storage, err := common.GetBodyStorage(c)
	if err == nil {
		request.Body, err = storage.NewReader()
		request.Bytes = storage.Size()
		c.Request.Body = io.NopCloser(storage)
	}
	request.readErr = err
	c.Set(upstreamRiskRequestKey, request)
	return func() {
		request.mu.Lock()
		defer request.mu.Unlock()
		if request.Body != nil {
			_ = request.Body.Close()
		}
	}
}

type upstreamRiskObservation struct {
	Row             model.UpstreamRiskRecord
	Request         *upstreamRiskRequest
	ResponseHeaders http.Header
	once            sync.Once
}

func newUpstreamRiskObservation(c *gin.Context, info *relaycommon.RelayInfo, status int, headers http.Header) *upstreamRiskObservation {
	if !common.IsUpstreamRiskRecordingEnabled() || c == nil || c.Request == nil || info == nil || info.IsChannelTest {
		return nil
	}
	requestValue, _ := c.Get(upstreamRiskRequestKey)
	request, _ := requestValue.(*upstreamRiskRequest)
	if request == nil {
		return nil
	}
	row := model.UpstreamRiskRecord{CreatedAt: time.Now().Unix(), RequestID: clippedAuditMetadata(c.GetString(common.RequestIdKey), 128), UserID: c.GetInt("id"), Username: clippedAuditMetadata(c.GetString("username"), 191), TokenID: c.GetInt("token_id"), TokenName: clippedAuditMetadata(c.GetString("token_name"), 191), ChannelID: c.GetInt("channel_id"), ChannelName: clippedAuditMetadata(c.GetString("channel_name"), 191), ModelName: clippedAuditMetadata(info.OriginModelName, 191), UpstreamModelName: clippedAuditMetadata(info.GetUpstreamModelName(), 191), Group: clippedAuditMetadata(info.UsingGroup, 191), Endpoint: clippedAuditMetadata(c.Request.URL.Path, 255), StatusCode: status, ErrorCode: "cyber_policy", RequestBytes: request.Bytes, CaptureComplete: true}
	row.NodeName = clippedAuditMetadata(common.NodeName, 191)
	row.ClientIP = request.Remote
	return &upstreamRiskObservation{Row: row, Request: request, ResponseHeaders: headers.Clone()}
}

func (observation *upstreamRiskObservation) observe(payload []byte) {
	observation.observePayload(payload, false, int64(len(payload)))
}

func containsCyberPolicyCode(payload []byte) bool {
	for offset := 0; offset < len(payload); {
		index := bytes.IndexAny(payload[offset:], "cC")
		if index < 0 {
			return bytes.Contains(payload, []byte(`\u`))
		}
		index += offset
		if index+len(upstreamRiskCode) <= len(payload) && bytes.EqualFold(payload[index:index+len(upstreamRiskCode)], upstreamRiskCode) {
			return true
		}
		offset = index + 1
	}
	// JSON permits escaped characters in error codes. Let the JSON detector
	// resolve those uncommon envelopes instead of discarding a valid match.
	return bytes.Contains(payload, []byte(`\u`))
}

func (observation *upstreamRiskObservation) observePayload(payload []byte, responseTruncated bool, responseBytes int64) {
	if observation == nil || !containsCyberPolicyCode(payload) {
		return
	}
	matched, message := DetectOpenAICyberPolicy(payload)
	if !matched {
		return
	}
	observation.once.Do(func() {
		select {
		case upstreamRiskWriters <- struct{}{}:
		default:
			upstreamRiskDropped.Add(1)
			common.SysError("upstream risk recorder is busy; diagnostic record skipped")
			return
		}
		row := observation.Row
		row.ErrorMessage = clippedAuditMetadata(message, 4096)
		row.ResponseBytes = responseBytes
		if responseTruncated {
			row.CaptureComplete = false
		}
		// Transfer the independent reader to the first writer before the handler
		// cleans up. Disk reads and compression stay off the relay response path.
		// Retried attempts share the completed, immutable request snapshot.
		original := observation.Request
		original.mu.Lock()
		var reader io.ReadCloser
		firstCapture := !original.captured
		if firstCapture {
			original.captured = true
			reader, original.Body = original.Body, nil
			original.captureReady = make(chan struct{})
		}
		ready := original.captureReady
		request := upstreamRiskRequest{Method: original.Method, URI: original.URI, Protocol: original.Protocol, Host: original.Host, Remote: original.Remote, Headers: original.Headers, Bytes: original.Bytes}
		original.mu.Unlock()
		// Payload memory is owned by this writer; neither Gin nor the relay body
		// storage survives into its goroutine. Response parsing remains untouched.
		response := append([]byte(nil), payload...)
		responseHeaders := observation.ResponseHeaders
		go func() {
			defer func() { <-upstreamRiskWriters }()
			if reader != nil {
				raw, readErr := io.ReadAll(io.LimitReader(reader, upstreamRiskMaxRequestBytes+1))
				_ = reader.Close()
				original.mu.Lock()
				original.raw, original.readErr = raw, readErr
				if len(raw) > upstreamRiskMaxRequestBytes {
					original.raw = raw[:upstreamRiskMaxRequestBytes]
					original.truncated = true
				}
				close(ready)
				original.mu.Unlock()
			} else if firstCapture && ready != nil {
				original.mu.Lock()
				close(ready)
				original.mu.Unlock()
			} else if ready != nil {
				<-ready
			}
			original.mu.Lock()
			body, readErr, truncated := original.raw, original.readErr, original.truncated
			original.mu.Unlock()
			note := ""
			if readErr != nil {
				row.CaptureComplete = false
				note = "Request body could not be read in full."
			}
			if truncated {
				row.CaptureComplete = false
				note = "Request body exceeded the 128 MiB diagnostic limit and was truncated."
			}
			if responseTruncated {
				if note != "" {
					note += " "
				}
				note += "Upstream response body exceeded the 2 MiB diagnostic limit and was truncated."
			}
			var compressed bytes.Buffer
			writer, zipErr := gzip.NewWriterLevel(&compressed, gzip.BestSpeed)
			if zipErr == nil {
				zipErr = writeUpstreamRiskTXT(writer, row, &request, body, responseHeaders, response, note)
				if closeErr := writer.Close(); zipErr == nil {
					zipErr = closeErr
				}
			}
			if zipErr == nil {
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				zipErr = model.CreateUpstreamRiskRecord(ctx, &row, compressed.Bytes())
				cancel()
			}
			if zipErr != nil {
				upstreamRiskFailed.Add(1)
				common.SysError("upstream risk diagnostic record could not be saved")
			}
		}()
	})
}

// ObserveUpstreamRiskResponse wraps bytes already consumed by the adaptor. It
// does not pre-read, buffer an entire SSE stream, or alter errors/retry policy.
func ObserveUpstreamRiskResponse(c *gin.Context, info *relaycommon.RelayInfo, response *http.Response) {
	if response == nil || response.Body == nil {
		return
	}
	observation := newUpstreamRiskObservation(c, info, response.StatusCode, response.Header)
	if observation == nil {
		return
	}
	contentType := strings.ToLower(response.Header.Get("Content-Type"))
	stream := strings.Contains(contentType, "text/event-stream") || (info.IsStream && !strings.Contains(contentType, "json") && response.StatusCode < 400)
	response.Body = &upstreamRiskBody{ReadCloser: response.Body, observation: observation, stream: stream}
}

type upstreamRiskBody struct {
	io.ReadCloser
	observation    *upstreamRiskObservation
	stream         bool
	pending        []byte
	event          []byte
	overflow       bool
	finished       bool
	totalBytes     int64
	eventTruncated bool
	mu             sync.Mutex
}

func (body *upstreamRiskBody) Read(p []byte) (int, error) {
	n, err := body.ReadCloser.Read(p)
	body.mu.Lock()
	defer body.mu.Unlock()
	if body.finished {
		return n, err
	}
	if n > 0 {
		body.totalBytes += int64(n)
		body.consume(p[:n])
	}
	if err != nil {
		body.finish()
	}
	return n, err
}

func (body *upstreamRiskBody) consume(data []byte) {
	if !body.stream {
		remaining := upstreamRiskMaxResponseBytes - len(body.pending)
		if remaining > 0 {
			if len(data) > remaining {
				body.pending = append(body.pending, data[:remaining]...)
				body.overflow = true
			} else {
				body.pending = append(body.pending, data...)
			}
		} else {
			body.overflow = true
		}
		return
	}
	for len(data) > 0 {
		at := bytes.IndexByte(data, '\n')
		segment := data
		if at >= 0 {
			segment = data[:at+1]
		}
		remaining := upstreamRiskMaxResponseBytes - len(body.pending)
		if remaining > 0 {
			if len(segment) > remaining {
				body.pending = append(body.pending, segment[:remaining]...)
				body.overflow = true
			} else {
				body.pending = append(body.pending, segment...)
			}
		} else {
			body.overflow = true
		}
		if at < 0 {
			return
		}
		if !body.overflow {
			body.line(bytes.TrimSpace(body.pending))
		}
		body.pending = body.pending[:0]
		body.overflow = false
		data = data[at+1:]
	}
}

func (body *upstreamRiskBody) line(line []byte) {
	if len(line) == 0 {
		if len(body.event) > 0 {
			body.observation.observePayload(body.event, body.eventTruncated, body.totalBytes)
			body.event = body.event[:0]
			body.eventTruncated = false
		}
		return
	}
	if bytes.HasPrefix(line, []byte("data:")) {
		line = bytes.TrimSpace(line[5:])
		if len(body.event)+len(line)+1 > upstreamRiskMaxResponseBytes {
			body.eventTruncated = true
			return
		}
		if len(body.event) > 0 {
			body.event = append(body.event, '\n')
		}
		body.event = append(body.event, line...)
		return
	}
	if bytes.HasPrefix(line, []byte("{")) {
		body.observation.observePayload(line, false, body.totalBytes)
	}
}

func (body *upstreamRiskBody) finish() {
	if body.finished {
		return
	}
	body.finished = true
	if body.stream {
		if len(body.pending) > 0 && !body.overflow {
			body.line(bytes.TrimSpace(body.pending))
		}
		if len(body.event) > 0 {
			body.observation.observePayload(body.event, body.eventTruncated, body.totalBytes)
		}
	} else if !body.overflow {
		body.observation.observePayload(body.pending, false, body.totalBytes)
	} else {
		body.observation.observePayload(body.pending, true, body.totalBytes)
	}
	body.pending, body.event = nil, nil
}

func (body *upstreamRiskBody) Close() error {
	// Close the transport without holding the capture lock: an in-flight Read
	// may need to return before Close can complete.
	err := body.ReadCloser.Close()
	body.mu.Lock()
	defer body.mu.Unlock()
	body.finish()
	return err
}

// NewUpstreamRiskWebSocketObserver records one triggering event and its original
// per-turn request, never a transcript of unrelated socket messages.
func NewUpstreamRiskWebSocketObserver(c *gin.Context, info *relaycommon.RelayInfo) func([]byte) {
	observation := newUpstreamRiskObservation(c, info, 0, nil)
	if observation == nil {
		return nil
	}
	return observation.observe
}

func writeUpstreamRiskTXT(writer io.Writer, row model.UpstreamRiskRecord, request *upstreamRiskRequest, body []byte, headers http.Header, response []byte, note string) error {
	status := strconv.Itoa(row.StatusCode)
	if row.StatusCode == 0 {
		status = "N/A (WebSocket event)"
	}
	if _, err := fmt.Fprintf(writer, "Upstream risk record\nTime: %s\nRequest ID: %s\nUser: %s (%d)\nToken: %s (%d)\nChannel: %s (%d)\nModel: %s\nUpstream model: %s\nGroup: %s\nError: cyber_policy\nCapture complete: %t\n%s\n\nCLIENT REQUEST\n%s %s %s\nHost: %s\nClient IP: %s\n", time.Unix(row.CreatedAt, 0).UTC().Format(time.RFC3339), row.RequestID, row.Username, row.UserID, row.TokenName, row.TokenID, row.ChannelName, row.ChannelID, row.ModelName, row.UpstreamModelName, row.Group, row.CaptureComplete, note, request.Method, request.URI, request.Protocol, request.Host, request.Remote); err != nil {
		return err
	}
	if err := writeRiskHeaders(writer, request.Headers); err != nil {
		return err
	}
	if _, err := io.WriteString(writer, "\n"); err != nil {
		return err
	}
	if _, err := writer.Write(body); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(writer, "\n\nUPSTREAM RESPONSE\nStatus: %s\n", status); err != nil {
		return err
	}
	if err := writeRiskHeaders(writer, headers); err != nil {
		return err
	}
	if _, err := io.WriteString(writer, "\n"); err != nil {
		return err
	}
	_, err := writer.Write(response)
	return err
}

func writeRiskHeaders(writer io.Writer, headers http.Header) error {
	keys := make([]string, 0, len(headers))
	for key := range headers {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		for _, value := range headers[key] {
			if _, err := fmt.Fprintf(writer, "%s: %s\n", key, value); err != nil {
				return err
			}
		}
	}
	return nil
}

func UpstreamRiskFilename(row model.UpstreamRiskRecord) string {
	name := func(value string) string {
		var out strings.Builder
		for _, r := range value {
			if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
				out.WriteRune(r)
			} else {
				out.WriteByte('_')
			}
			if out.Len() > 40 {
				break
			}
		}
		if out.Len() == 0 {
			return "unknown"
		}
		return out.String()
	}
	return "cyber_" + time.Unix(row.CreatedAt, 0).UTC().Format("20060102T150405Z") + "_u" + strconv.Itoa(row.UserID) + "_t" + strconv.Itoa(row.TokenID) + "_c" + strconv.Itoa(row.ChannelID) + "_" + name(row.ModelName) + "_" + strconv.FormatInt(row.ID, 10) + ".txt"
}
