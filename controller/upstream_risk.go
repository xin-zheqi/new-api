package controller

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Bound the diagnostic payload memory, temporary disk use, and database work
// of concurrent administrator downloads independently of live relay traffic.
var upstreamRiskDownloadSlots = make(chan struct{}, 2)

const (
	upstreamRiskMaxTXTBytes   = 256 << 20
	upstreamRiskMaxZIPBytes   = 256 << 20
	upstreamRiskMaxZIPRecords = 5000
	upstreamRiskMaxZIPText    = 1 << 30
)

var errUpstreamRiskExportTooLarge = errors.New("upstream risk export exceeds configured limits")

type upstreamRiskLimitedWriter struct {
	writer    io.Writer
	remaining int64
}

func (writer *upstreamRiskLimitedWriter) Write(data []byte) (int, error) {
	if writer.remaining <= 0 {
		return 0, errUpstreamRiskExportTooLarge
	}
	if int64(len(data)) <= writer.remaining {
		n, err := writer.writer.Write(data)
		writer.remaining -= int64(n)
		return n, err
	}
	limit := int(writer.remaining)
	n, err := writer.writer.Write(data[:limit])
	writer.remaining -= int64(n)
	if err != nil {
		return n, err
	}
	return n, errUpstreamRiskExportTooLarge
}

// Cancellation must stop archive generation as well as the HTTP download.
type upstreamRiskExportReader struct {
	ctx    context.Context
	reader io.Reader
}

func (reader upstreamRiskExportReader) Read(buffer []byte) (int, error) {
	if err := reader.ctx.Err(); err != nil {
		return 0, err
	}
	return reader.reader.Read(buffer)
}

func upstreamRiskFilter(c *gin.Context, paginate bool) (model.UpstreamRiskFilter, error) {
	filter := model.UpstreamRiskFilter{Page: 1, PageSize: 20}
	for _, value := range []struct {
		key    string
		target *int64
	}{{"start_timestamp", &filter.Start}, {"end_timestamp", &filter.End}} {
		if raw := c.Query(value.key); raw != "" {
			parsed, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || parsed < 0 {
				return filter, errors.New("invalid time range")
			}
			*value.target = parsed
		}
	}
	if filter.End > 0 && filter.Start > filter.End {
		return filter, errors.New("invalid time range")
	}
	filter.Username, filter.TokenName, filter.ModelName, filter.RequestID, filter.Group, filter.ClientIP, filter.NodeName = strings.TrimSpace(c.Query("username")), strings.TrimSpace(c.Query("token_name")), strings.TrimSpace(c.Query("model_name")), strings.TrimSpace(c.Query("request_id")), strings.TrimSpace(c.Query("group")), strings.TrimSpace(c.Query("client_ip")), strings.TrimSpace(c.Query("node_name"))
	for _, value := range []struct {
		key  string
		text string
	}{{"username", filter.Username}, {"token_name", filter.TokenName}, {"model_name", filter.ModelName}, {"request_id", filter.RequestID}, {"group", filter.Group}, {"client_ip", filter.ClientIP}, {"node_name", filter.NodeName}} {
		if len(value.text) > 191 {
			return filter, fmt.Errorf("%s is too long", value.key)
		}
	}
	for _, value := range []struct {
		key    string
		target *int
	}{{"user_id", &filter.UserID}, {"token_id", &filter.TokenID}} {
		if raw := c.Query(value.key); raw != "" {
			parsed, err := strconv.Atoi(raw)
			if err != nil || parsed < 1 {
				return filter, fmt.Errorf("invalid %s", value.key)
			}
			*value.target = parsed
		}
	}
	if raw := c.Query("channel_id"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 {
			return filter, errors.New("invalid channel id")
		}
		filter.ChannelID = parsed
	}
	if paginate {
		if raw := c.Query("page"); raw != "" {
			page, err := strconv.Atoi(raw)
			if err != nil || page < 1 || page > 1000000 {
				return filter, errors.New("invalid page")
			}
			filter.Page = page
		}
		if raw := c.Query("page_size"); raw != "" {
			size, err := strconv.Atoi(raw)
			if err != nil || size < 1 || size > 100 {
				return filter, errors.New("page size must be between 1 and 100")
			}
			filter.PageSize = size
		}
	}
	return filter, nil
}

func ListUpstreamRiskRecords(c *gin.Context) {
	filter, err := upstreamRiskFilter(c, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	rows, total, err := model.ListUpstreamRiskRecords(c.Request.Context(), filter)
	if err != nil {
		common.ApiError(c, errors.New("Unable to load upstream risk records"))
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows, "total": total, "page": filter.Page, "page_size": filter.PageSize, "recording_enabled": common.IsUpstreamRiskRecordingEnabled(), "recorder": service.UpstreamRiskRecorderStats()})
}

func DownloadUpstreamRiskRecord(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		c.Status(http.StatusNotFound)
		return
	}
	select {
	case upstreamRiskDownloadSlots <- struct{}{}:
		defer func() { <-upstreamRiskDownloadSlots }()
	default:
		c.Status(http.StatusTooManyRequests)
		return
	}
	row, compressed, err := model.GetUpstreamRiskRecord(c.Request.Context(), id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.Status(http.StatusNotFound)
		} else {
			c.Status(http.StatusInternalServerError)
		}
		return
	}
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	temporary, err := os.CreateTemp("", "new-api-upstream-risk-*.txt")
	if err != nil {
		_ = reader.Close()
		c.Status(http.StatusInternalServerError)
		return
	}
	path := temporary.Name()
	defer func() { _ = temporary.Close(); _ = os.Remove(path) }()
	limited := &upstreamRiskLimitedWriter{writer: temporary, remaining: upstreamRiskMaxTXTBytes}
	_, copyErr := io.Copy(limited, upstreamRiskExportReader{c.Request.Context(), reader})
	closeReaderErr := reader.Close()
	if errors.Is(copyErr, errUpstreamRiskExportTooLarge) {
		c.Status(http.StatusRequestEntityTooLarge)
		return
	}
	if copyErr != nil || closeReaderErr != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	if _, err = temporary.Seek(0, io.SeekStart); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	stat, err := temporary.Stat()
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	c.Header("Content-Type", "text/plain; charset=utf-8")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": service.UpstreamRiskFilename(row)}))
	c.Header("Content-Length", strconv.FormatInt(stat.Size(), 10))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Accel-Buffering", "no")
	_, _ = io.Copy(c.Writer, upstreamRiskExportReader{c.Request.Context(), temporary})
}

func ExportUpstreamRiskRecords(c *gin.Context) {
	filter, err := upstreamRiskFilter(c, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	select {
	case upstreamRiskDownloadSlots <- struct{}{}:
		defer func() { <-upstreamRiskDownloadSlots }()
	default:
		c.Status(http.StatusTooManyRequests)
		return
	}
	// Complete and validate the ZIP before attachment headers; failures cannot
	// look like successful archives with records silently missing.
	temporary, err := os.CreateTemp("", "new-api-upstream-risk-*.zip")
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	path := temporary.Name()
	defer func() { _ = temporary.Close(); _ = os.Remove(path) }()
	archive := zip.NewWriter(&upstreamRiskLimitedWriter{writer: temporary, remaining: upstreamRiskMaxZIPBytes})
	var recordCount int
	remainingText := int64(upstreamRiskMaxZIPText)
	err = model.WalkUpstreamRiskRecords(c.Request.Context(), filter, func(row model.UpstreamRiskRecord, compressed []byte) error {
		if recordCount >= upstreamRiskMaxZIPRecords {
			return errUpstreamRiskExportTooLarge
		}
		recordCount++
		reader, err := gzip.NewReader(bytes.NewReader(compressed))
		if err != nil {
			return err
		}
		file, err := archive.Create(service.UpstreamRiskFilename(row))
		if err == nil {
			// Bound decompression work too: highly compressible payloads must
			// not evade the archive byte limit and monopolize the exporter.
			limited := &upstreamRiskLimitedWriter{writer: file, remaining: remainingText}
			_, err = io.Copy(limited, upstreamRiskExportReader{c.Request.Context(), reader})
			remainingText = limited.remaining
		}
		closeErr := reader.Close()
		if err == nil {
			err = closeErr
		}
		return err
	})
	closeArchiveErr := archive.Close()
	if err == nil {
		err = closeArchiveErr
	}
	if err != nil {
		common.SysError("upstream risk export stopped before completion")
		if errors.Is(err, errUpstreamRiskExportTooLarge) || errors.Is(closeArchiveErr, errUpstreamRiskExportTooLarge) {
			c.Status(http.StatusRequestEntityTooLarge)
			return
		}
		c.Status(http.StatusInternalServerError)
		return
	}
	if _, err = temporary.Seek(0, io.SeekStart); err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	stat, err := temporary.Stat()
	if err != nil {
		c.Status(http.StatusInternalServerError)
		return
	}
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "upstream-risk-" + time.Now().UTC().Format("20060102T150405Z") + ".zip"}))
	c.Header("Content-Length", strconv.FormatInt(stat.Size(), 10))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Accel-Buffering", "no")
	_, _ = io.Copy(c.Writer, upstreamRiskExportReader{c.Request.Context(), temporary})
}
