package model

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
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
	// Only short rolling presets request subhour detail. Zero preserves the
	// persisted hourly read model used by explicit timestamps and long periods.
	UsageBucketSeconds int64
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
	// These are inclusive UTC bucket starts. Short rolling periods filter logs
	// by their exact requested times, so both boundary buckets may be partial.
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
// section. Short rolling usage reads recorded numeric log fields; other ranges
// use persisted hourly aggregates (flushed every DataExportInterval minutes).
func GetUserWorkspaceActivity(ctx context.Context, userId int, options WorkspaceActivityOptions) (*UserWorkspaceActivity, error) {
	if userId <= 0 || options.Now <= 0 {
		return nil, errors.New("invalid workspace activity identity or time")
	}
	bucketSeconds := options.UsageBucketSeconds
	if bucketSeconds == 0 {
		bucketSeconds = 3600
	}
	if options.Usage {
		duration := options.EndTimestamp - options.StartTimestamp
		if options.StartTimestamp <= 0 || options.EndTimestamp < options.StartTimestamp || options.EndTimestamp > options.Now || duration > WorkspaceUsageMaxRangeSeconds {
			return nil, errors.New("invalid workspace usage time range")
		}
		switch bucketSeconds {
		case 3600:
			if options.StartTimestamp%3600 != 0 || options.EndTimestamp%3600 != 0 {
				return nil, errors.New("invalid workspace usage hour boundaries")
			}
		case 300:
			if duration != 3600 {
				return nil, errors.New("invalid workspace detailed usage range")
			}
		case 900:
			if duration != 10800 && duration != 18000 {
				return nil, errors.New("invalid workspace detailed usage range")
			}
		default:
			return nil, errors.New("invalid workspace usage bucket size")
		}
		// Disabling consumption logs must not replace durable hourly statistics
		// with a misleading empty detailed chart.
		if bucketSeconds < 3600 && !common.LogConsumeEnabled {
			bucketSeconds = 3600
			options.StartTimestamp -= options.StartTimestamp % 3600
			options.EndTimestamp -= options.EndTimestamp % 3600
		}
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
		usage := &WorkspaceActivityUsageData{
			StartTimestamp: options.StartTimestamp - options.StartTimestamp%bucketSeconds,
			EndTimestamp:   options.EndTimestamp - options.EndTimestamp%bucketSeconds,
			BucketSeconds:  bucketSeconds,
			Hourly:         []WorkspaceActivityHour{},
		}
		if bucketSeconds < 3600 {
			if LOG_DB == nil {
				return nil, errors.New("workspace detailed usage database is unavailable")
			}
			// The user/time index bounds this scan to at most five hours for
			// one account. Aggregate only numeric fields, never request content.
			// Preserve QuotaData's input+output Token semantics across presets;
			// this also works before the separate total_tokens migration.
			bucket := "logs.created_at - (logs.created_at % " + strconv.FormatInt(bucketSeconds, 10) + ")"
			// A highly active account must not hold a database connection
			// indefinitely just to populate an optional console preview.
			queryContext, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			if err := LOG_DB.WithContext(queryContext).Model(&Log{}).
				Select(bucket+" AS created_at, COALESCE(SUM(quota), 0) AS quota, COUNT(*) AS count, COALESCE(SUM(prompt_tokens), 0) + COALESCE(SUM(completion_tokens), 0) AS token_used").
				Where("user_id = ? AND type = ? AND logs.created_at >= ? AND logs.created_at <= ?", userId, LogTypeConsume, options.StartTimestamp, options.EndTimestamp).
				Group(bucket).Order("created_at ASC").Limit(int((options.EndTimestamp-options.StartTimestamp)/bucketSeconds) + 1).Scan(&usage.Hourly).Error; err != nil {
				return nil, err
			}
		} else {
			if DB == nil {
				return nil, errors.New("workspace usage database is unavailable")
			}
			// Collapse model/token/channel/node dimensions in SQL so long
			// periods return at most 721 hours without scanning raw log history.
			// Only the periodically flushed chart can tolerate replica lag;
			// recent log previews and short rolling usage remain on the writer.
			hours, err := readFromReplicaContext(ctx, DB, func(db *gorm.DB) ([]WorkspaceActivityHour, error) {
				hours := []WorkspaceActivityHour{}
				err := db.Model(&QuotaData{}).
					Select("created_at, COALESCE(SUM(quota), 0) AS quota, COALESCE(SUM(count), 0) AS count, COALESCE(SUM(token_used), 0) AS token_used").
					Where("user_id = ? AND created_at >= ? AND created_at <= ?", userId, options.StartTimestamp, options.EndTimestamp).
					Group("created_at").Order("created_at ASC").Limit(int(WorkspaceUsageMaxRangeSeconds/3600) + 1).Scan(&hours).Error
				return hours, err
			})
			if err != nil {
				return nil, err
			}
			usage.Hourly = hours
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
