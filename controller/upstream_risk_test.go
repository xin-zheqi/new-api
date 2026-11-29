package controller

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestUpstreamRiskHTTP(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.UpstreamRiskRecord{}, &model.UpstreamRiskPayload{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB; assert.NoError(t, connection.Close()) })
	previousEnabled := common.IsUpstreamRiskRecordingEnabled()
	common.SetUpstreamRiskRecordingEnabled(false)
	t.Cleanup(func() { common.SetUpstreamRiskRecordingEnabled(previousEnabled) })
	exportDir := t.TempDir()
	t.Setenv("TMPDIR", exportDir)
	engine := gin.New()
	engine.GET("/api/upstream-risk", ListUpstreamRiskRecords)
	engine.GET("/api/upstream-risk/export", ExportUpstreamRiskRecords)
	engine.GET("/api/upstream-risk/:id/download", DownloadUpstreamRiskRecord)
	payloads := []string{"CLIENT REQUEST\n私密请求正文一\nUPSTREAM RESPONSE\ncyber_policy", "CLIENT REQUEST\nsecond private request\nUPSTREAM RESPONSE\nblocked", "third matching private request"}
	rows := []model.UpstreamRiskRecord{
		{CreatedAt: 1800000000, Username: "alice", UserID: 1, TokenName: "教学令牌", TokenID: 11, ModelName: "model-a", ChannelID: 5, ClientIP: "203.0.113.1", NodeName: "node-a", CaptureComplete: true},
		{CreatedAt: 1800000001, Username: "bob", UserID: 2, TokenName: "other", TokenID: 12, ModelName: "model-b", ChannelID: 6, ClientIP: "203.0.113.2", NodeName: "node-b", CaptureComplete: true},
		{CreatedAt: 1800000002, Username: "alice", UserID: 1, TokenName: "教学令牌", TokenID: 11, ModelName: "model-a", ChannelID: 5, ClientIP: "203.0.113.1", NodeName: "node-a", CaptureComplete: true},
	}
	for i := range rows {
		var compressed bytes.Buffer
		writer := gzip.NewWriter(&compressed)
		_, err := io.WriteString(writer, payloads[i])
		require.NoError(t, err)
		require.NoError(t, writer.Close())
		require.NoError(t, model.CreateUpstreamRiskRecord(context.Background(), &rows[i], compressed.Bytes()))
	}
	t.Run("list excludes diagnostic body and remains available while disabled", func(t *testing.T) {
		response := httptest.NewRecorder()
		query := url.Values{"username": {"alice"}, "token_name": {"教学令牌"}, "model_name": {"model-a"}, "channel_id": {"5"}, "page": {"2"}, "page_size": {"1"}}
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk?"+query.Encode(), nil))
		require.Equal(t, http.StatusOK, response.Code)
		var output struct {
			Success bool
			Data    struct {
				Items            []model.UpstreamRiskRecord
				Total            int64
				Page             int
				PageSize         int  `json:"page_size"`
				RecordingEnabled bool `json:"recording_enabled"`
			}
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
		assert.True(t, output.Success)
		assert.False(t, output.Data.RecordingEnabled)
		assert.EqualValues(t, 2, output.Data.Total)
		assert.Equal(t, 2, output.Data.Page)
		assert.Equal(t, 1, output.Data.PageSize)
		require.Len(t, output.Data.Items, 1)
		assert.Equal(t, rows[0].ID, output.Data.Items[0].ID)
		for _, payload := range payloads {
			assert.NotContains(t, response.Body.String(), payload)
		}
	})
	t.Run("all metadata filters are applied together", func(t *testing.T) {
		query := url.Values{"user_id": {"1"}, "token_id": {"11"}, "client_ip": {"203.0.113.1"}, "node_name": {"node-a"}, "username": {"alice"}}
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk?"+query.Encode(), nil))
		var output struct {
			Data struct {
				Items []model.UpstreamRiskRecord
				Total int64
			}
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
		assert.EqualValues(t, 2, output.Data.Total)
		require.Len(t, output.Data.Items, 2)
		for _, row := range output.Data.Items {
			assert.Equal(t, 1, row.UserID)
			assert.Equal(t, 11, row.TokenID)
			assert.Equal(t, "203.0.113.1", row.ClientIP)
			assert.Equal(t, "node-a", row.NodeName)
		}
	})
	t.Run("download returns original UTF-8 text", func(t *testing.T) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/"+strconv.FormatInt(rows[0].ID, 10)+"/download", nil))
		assert.Equal(t, http.StatusOK, response.Code)
		assert.Equal(t, payloads[0], response.Body.String())
		assert.Contains(t, response.Header().Get("Content-Type"), "text/plain")
		assert.Contains(t, response.Header().Get("Content-Disposition"), "attachment")
		assert.Equal(t, "no-store", response.Header().Get("Cache-Control"))
	})
	t.Run("bulk export includes all matching rows regardless of page", func(t *testing.T) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/export?username=alice&page=2&page_size=1", nil))
		require.Equal(t, http.StatusOK, response.Code)
		assert.Contains(t, response.Header().Get("Content-Type"), "application/zip")
		assert.Equal(t, "no-store", response.Header().Get("Cache-Control"))
		archive, err := zip.NewReader(bytes.NewReader(response.Body.Bytes()), int64(response.Body.Len()))
		require.NoError(t, err)
		require.Len(t, archive.File, 2)
		var downloaded []string
		for _, file := range archive.File {
			assert.True(t, strings.HasSuffix(file.Name, ".txt"))
			assert.NotContains(t, file.Name, "/")
			reader, err := file.Open()
			require.NoError(t, err)
			content, err := io.ReadAll(reader)
			require.NoError(t, err)
			require.NoError(t, reader.Close())
			downloaded = append(downloaded, string(content))
		}
		assert.ElementsMatch(t, []string{payloads[0], payloads[2]}, downloaded)
		assert.NotEqual(t, archive.File[0].Name, archive.File[1].Name)
	})
	t.Run("invalid filters do not execute a download", func(t *testing.T) {
		for _, query := range []string{"page=0", "page_size=101", "channel_id=-1", "start_timestamp=200&end_timestamp=100", "start_timestamp=x"} {
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk?"+query, nil))
			var output struct{ Success bool }
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			assert.False(t, output.Success, query)
			assert.NotContains(t, response.Body.String(), "alice")
		}
	})
	t.Run("unknown record returns 404", func(t *testing.T) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/999999/download", nil))
		assert.Equal(t, http.StatusNotFound, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"))
	})
	t.Run("corrupt payload never becomes successful TXT", func(t *testing.T) {
		row := model.UpstreamRiskRecord{CreatedAt: 1800000003, Username: "corrupt"}
		require.NoError(t, model.CreateUpstreamRiskRecord(context.Background(), &row, []byte("not gzip")))
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/"+strconv.FormatInt(row.ID, 10)+"/download", nil))
		assert.Equal(t, http.StatusInternalServerError, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"), "error must not prompt saving a fake TXT")
	})
	t.Run("corrupt first payload cannot produce an empty successful ZIP", func(t *testing.T) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/export?username=corrupt", nil))
		assert.Equal(t, http.StatusInternalServerError, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"))
	})
	t.Run("gzip checksum failure is rejected before TXT headers", func(t *testing.T) {
		var compressed bytes.Buffer
		writer := gzip.NewWriter(&compressed)
		_, err := io.WriteString(writer, "text with a corrupt checksum")
		require.NoError(t, err)
		require.NoError(t, writer.Close())
		encoded := compressed.Bytes()
		encoded[len(encoded)-8] ^= 1
		row := model.UpstreamRiskRecord{CreatedAt: 1800000003, Username: "corrupt-crc"}
		require.NoError(t, model.CreateUpstreamRiskRecord(context.Background(), &row, encoded))
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/"+strconv.FormatInt(row.ID, 10)+"/download", nil))
		assert.Equal(t, http.StatusInternalServerError, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"))
		assert.Empty(t, response.Body.String())
	})
	t.Run("missing later payload cannot finalize a partial successful ZIP", func(t *testing.T) {
		require.NoError(t, db.Delete(&model.UpstreamRiskPayload{}, "record_id = ?", rows[2].ID).Error)
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/export?username=alice", nil))
		if response.Code == http.StatusInternalServerError {
			assert.Empty(t, response.Header().Get("Content-Disposition"))
			return
		}
		_, err := zip.NewReader(bytes.NewReader(response.Body.Bytes()), int64(response.Body.Len()))
		assert.Error(t, err, "a stream failure must not masquerade as a complete archive with missing records")
	})
	t.Run("temporary exports are removed after success and failure", func(t *testing.T) {
		files, err := os.ReadDir(exportDir)
		require.NoError(t, err)
		assert.Empty(t, files)
	})
	t.Run("canceled export removes its temporary archive", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		request := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/upstream-risk/export?username=alice", nil)
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, request)
		assert.Equal(t, http.StatusInternalServerError, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"))
		files, err := os.ReadDir(exportDir)
		require.NoError(t, err)
		assert.Empty(t, files)
	})
}

func TestUpstreamRiskExportReaderStopsOnCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	reader := upstreamRiskExportReader{ctx: ctx, reader: strings.NewReader("payload")}
	cancel()
	buffer := make([]byte, 16)
	_, err := reader.Read(buffer)
	assert.ErrorIs(t, err, context.Canceled)
}

func TestUpstreamRiskLimitedWriterStopsAtConfiguredSize(t *testing.T) {
	for _, parts := range [][]string{{"1234", "567"}, {"12", "34567"}} {
		var output bytes.Buffer
		writer := upstreamRiskLimitedWriter{writer: &output, remaining: 4}
		_, err := writer.Write([]byte(parts[0]))
		require.NoError(t, err)
		n, err := writer.Write([]byte(parts[1]))
		assert.ErrorIs(t, err, errUpstreamRiskExportTooLarge)
		assert.Equal(t, 4-len(parts[0]), n)
		assert.Equal(t, "1234", output.String())
	}
}

func TestUpstreamRiskExportRecordLimitDeletesTemporaryArchive(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.UpstreamRiskRecord{}, &model.UpstreamRiskPayload{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB; assert.NoError(t, connection.Close()) })
	exportDir := t.TempDir()
	for _, key := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(key, exportDir)
	}
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	_, err = io.WriteString(writer, "diagnostic request")
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	rows := make([]model.UpstreamRiskRecord, upstreamRiskMaxZIPRecords+1)
	payloads := make([]model.UpstreamRiskPayload, len(rows))
	for index := range rows {
		rows[index] = model.UpstreamRiskRecord{ID: int64(index + 1), CreatedAt: 1800000000}
		payloads[index] = model.UpstreamRiskPayload{RecordID: rows[index].ID, Data: compressed.Bytes()}
	}
	require.NoError(t, db.CreateInBatches(rows, 50).Error)
	require.NoError(t, db.CreateInBatches(payloads, 50).Error)
	engine := gin.New()
	engine.GET("/api/upstream-risk/export", ExportUpstreamRiskRecords)
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/upstream-risk/export", nil))
	assert.Equal(t, http.StatusRequestEntityTooLarge, response.Code)
	assert.Empty(t, response.Header().Get("Content-Disposition"))
	assert.Empty(t, response.Body.String(), "an incomplete ZIP must never be sent")
	files, err := os.ReadDir(exportDir)
	require.NoError(t, err)
	assert.Empty(t, files)
}

func TestUpstreamRiskExportInterruptedCleanup(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.UpstreamRiskRecord{}, &model.UpstreamRiskPayload{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB; assert.NoError(t, connection.Close()) })
	exportDir := t.TempDir()
	// Windows and Unix choose different environment variables for os.TempDir.
	for _, name := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(name, exportDir)
	}
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	_, err = io.WriteString(writer, strings.Repeat("complete diagnostic request and response\n", 4000))
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	row := model.UpstreamRiskRecord{CreatedAt: 1800000000, Username: "interrupted"}
	require.NoError(t, model.CreateUpstreamRiskRecord(context.Background(), &row, compressed.Bytes()))
	engine := gin.New()
	engine.GET("/api/upstream-risk/export", ExportUpstreamRiskRecords)
	engine.GET("/api/upstream-risk/:id/download", DownloadUpstreamRiskRecord)
	paths := []string{
		"/api/upstream-risk/" + strconv.FormatInt(row.ID, 10) + "/download",
		"/api/upstream-risk/export?username=interrupted",
	}
	for _, path := range paths {
		t.Run("write_failure_"+path, func(t *testing.T) {
			response := &interruptedRiskDownloadWriter{ResponseRecorder: httptest.NewRecorder(), t: t, exportDir: exportDir, writeErr: errors.New("client disconnected")}
			engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			assert.Equal(t, 1, response.writes)
			assert.True(t, response.sawTemporary, "the interrupted handler must have created an export")
			files, err := os.ReadDir(exportDir)
			require.NoError(t, err)
			assert.Empty(t, files)
		})
		t.Run("cancel_during_download_"+path, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			response := &interruptedRiskDownloadWriter{ResponseRecorder: httptest.NewRecorder(), t: t, exportDir: exportDir, cancel: cancel}
			engine.ServeHTTP(response, httptest.NewRequestWithContext(ctx, http.MethodGet, path, nil))
			assert.Equal(t, 1, response.writes, "cancellation must stop subsequent export reads")
			assert.ErrorIs(t, ctx.Err(), context.Canceled)
			assert.True(t, response.sawTemporary)
			files, err := os.ReadDir(exportDir)
			require.NoError(t, err)
			assert.Empty(t, files)
		})
	}
	t.Run("cancel_during_zip_generation", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		sawTemporary := false
		err := db.Callback().Query().After("gorm:query").Register("risk_test_cancel_payload", func(tx *gorm.DB) {
			if tx.Statement.Table != "upstream_risk_payloads" {
				return
			}
			files, globErr := filepath.Glob(filepath.Join(exportDir, "new-api-upstream-risk-*.zip"))
			require.NoError(t, globErr)
			sawTemporary = len(files) == 1
			cancel()
		})
		require.NoError(t, err)
		defer func() { assert.NoError(t, db.Callback().Query().Remove("risk_test_cancel_payload")) }()
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequestWithContext(ctx, http.MethodGet, paths[1], nil))
		assert.True(t, sawTemporary, "cancel after archive creation, during a real payload query")
		assert.Equal(t, http.StatusInternalServerError, response.Code)
		assert.Empty(t, response.Header().Get("Content-Disposition"))
		assert.Empty(t, response.Body.String())
		files, err := os.ReadDir(exportDir)
		require.NoError(t, err)
		assert.Empty(t, files)
	})
}

// Observe real handler writes after its export is created, then simulate a
// client cancellation or network write failure at the HTTP boundary.
type interruptedRiskDownloadWriter struct {
	*httptest.ResponseRecorder
	t            *testing.T
	exportDir    string
	writeErr     error
	cancel       context.CancelFunc
	writes       int
	sawTemporary bool
}

func (writer *interruptedRiskDownloadWriter) Write(data []byte) (int, error) {
	writer.writes++
	files, err := os.ReadDir(writer.exportDir)
	require.NoError(writer.t, err)
	writer.sawTemporary = len(files) == 1
	if writer.cancel != nil {
		writer.cancel()
	}
	if writer.writeErr != nil {
		return 0, writer.writeErr
	}
	return writer.ResponseRecorder.Write(data)
}
