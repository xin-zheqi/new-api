package model

import (
	"context"
	"errors"

	"github.com/QuantumNous/new-api/common"
)

// WorkspaceUsageMaxRangeSeconds bounds the console preview independently of
// the raw log history. Both the HTTP layer and model enforce this limit.
const WorkspaceUsageMaxRangeSeconds int64 = 30 * 24 * 3600

type WorkspaceActivityOptions struct {
	Logs           bool
	Usage          bool
	Now            int64
	StartTimestamp int64
	EndTimestamp   int64
}

// These projection types intentionally exclude request bodies, diagnostic
// metadata, channel details, and identifiers belonging to other accounts.
type WorkspaceActivityLog struct {
	CreatedAt        int64  `json:"created_at"`
	ModelName        string `json:"model_name"`
	TokenName        string `json:"token_name"`
	Type             int    `json:"type"`
	Quota            int    `json:"quota"`
	PromptTokens     int    `json:"prompt_tokens"`
	CompletionTokens int    `json:"completion_tokens"`
	UseTime          int    `json:"use_time"`
	RequestId        string `json:"request_id"`
	IsStream         bool   `json:"is_stream"`
}

type WorkspaceActivityLogs struct {
	StartTimestamp int64                  `json:"start_timestamp"`
	EndTimestamp   int64                  `json:"end_timestamp"`
	Items          []WorkspaceActivityLog `json:"items"`
}

type WorkspaceActivityHour struct {
	CreatedAt int64 `json:"created_at"`
	Quota     int64 `json:"quota"`
	Count     int64 `json:"count"`
	TokenUsed int64 `json:"token_used"`
}

type WorkspaceActivityUsageData struct {
	// These are inclusive UTC hour bucket starts, not precise observation or
	// refresh times. The last bucket can contain only part of its hour.
	StartTimestamp int64                   `json:"start_timestamp"`
	EndTimestamp   int64                   `json:"end_timestamp"`
	BucketSeconds  int64                   `json:"bucket_seconds"`
	Quota          int64                   `json:"quota"`
	Count          int64                   `json:"count"`
	TokenUsed      int64                   `json:"token_used"`
	Hourly         []WorkspaceActivityHour `json:"hourly"`
}

type WorkspaceActivityUsage struct {
	Enabled bool `json:"enabled"`
	*WorkspaceActivityUsageData
}

type UserWorkspaceActivity struct {
	Logs  *WorkspaceActivityLogs  `json:"logs,omitempty"`
	Usage *WorkspaceActivityUsage `json:"usage,omitempty"`
}

// GetUserWorkspaceActivity performs at most one bounded query per requested
// section. Usage reads persisted hourly aggregates (normally flushed every
// DataExportInterval minutes), not live request counts or raw log statistics.
func GetUserWorkspaceActivity(ctx context.Context, userId int, options WorkspaceActivityOptions) (*UserWorkspaceActivity, error) {
	if userId <= 0 || options.Now <= 0 {
		return nil, errors.New("invalid workspace activity identity or time")
	}
	if options.Usage && (options.StartTimestamp <= 0 || options.EndTimestamp < options.StartTimestamp || options.EndTimestamp > options.Now || options.EndTimestamp-options.StartTimestamp > WorkspaceUsageMaxRangeSeconds || options.StartTimestamp%3600 != 0 || options.EndTimestamp%3600 != 0) {
		return nil, errors.New("invalid workspace usage time range")
	}
	result := &UserWorkspaceActivity{}
	if options.Logs {
		if LOG_DB == nil {
			return nil, errors.New("workspace log database is unavailable")
		}
		result.Logs = &WorkspaceActivityLogs{
			StartTimestamp: options.Now - 7*86400,
			EndTimestamp:   options.Now,
			Items:          []WorkspaceActivityLog{},
		}
		order := "created_at DESC, id DESC"
		if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
			order = clickHouseLogOrder("")
		}
		// The user/time index restricts the seven-day range and supplies this
		// order, letting the database stop after five matching events. No
		// COUNT or large content/other columns are needed for this preview.
		if err := LOG_DB.WithContext(ctx).Model(&Log{}).
			Select("created_at", "model_name", "token_name", "type", "quota", "prompt_tokens", "completion_tokens", "use_time", "request_id", "is_stream").
			Where("user_id = ? AND type IN ? AND created_at >= ? AND created_at <= ?", userId, []int{LogTypeConsume, LogTypeError}, result.Logs.StartTimestamp, result.Logs.EndTimestamp).
			Order(order).Limit(5).Scan(&result.Logs.Items).Error; err != nil {
			return nil, err
		}
	}
	if options.Usage {
		result.Usage = &WorkspaceActivityUsage{Enabled: common.DataExportEnabled}
		if !result.Usage.Enabled {
			return result, nil
		}
		if DB == nil {
			return nil, errors.New("workspace usage database is unavailable")
		}
		usage := &WorkspaceActivityUsageData{
			StartTimestamp: options.StartTimestamp,
			EndTimestamp:   options.EndTimestamp,
			BucketSeconds:  3600,
			Hourly:         []WorkspaceActivityHour{},
		}
		// The user/time index restricts the scan to this user's time window.
		// Collapse model/token/channel/node dimensions in SQL so the response
		// has at most 721 inclusive hours, regardless of dimension count.
		if err := DB.WithContext(ctx).Model(&QuotaData{}).
			Select("created_at, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(count), 0) AS count, COALESCE(SUM(token_used), 0) AS token_used").
			Where("user_id = ? AND created_at >= ? AND created_at <= ?", userId, options.StartTimestamp, options.EndTimestamp).
			Group("created_at").Order("created_at ASC").Limit(int(WorkspaceUsageMaxRangeSeconds/3600) + 1).Scan(&usage.Hourly).Error; err != nil {
			return nil, err
		}
		for _, hour := range usage.Hourly {
			usage.Quota += hour.Quota
			usage.Count += hour.Count
			usage.TokenUsed += hour.TokenUsed
		}
		result.Usage.WorkspaceActivityUsageData = usage
	}
	return result, nil
}
