package model

import (
	"context"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// This deliberately models a released log schema without total_tokens. The
// detailed console view must not require that unrelated migration to finish.
type workspaceUsageLegacyLog struct {
	Id               int   `gorm:"primaryKey;index:idx_logs_user_created_at_id,priority:3"`
	UserId           int   `gorm:"index:idx_logs_user_created_at_id,priority:1"`
	CreatedAt        int64 `gorm:"type:bigint;index:idx_logs_user_created_at_id,priority:2"`
	Type             int
	Quota            int
	PromptTokens     int
	CompletionTokens int
	Content          string
	Other            string
}

func (workspaceUsageLegacyLog) TableName() string { return "logs" }

func TestWorkspaceDetailedUsageDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			logDB, reads := openWorkspaceActivityTestDatabase(t, engine, true)
			require.False(t, logDB.Migrator().HasTable(&Log{}), "requires an empty dedicated activity log database")
			require.NoError(t, logDB.AutoMigrate(&workspaceUsageLegacyLog{}))
			t.Cleanup(func() { assert.NoError(t, logDB.Migrator().DropTable(&workspaceUsageLegacyLog{})) })
			previousDB, previousLogDB := DB, LOG_DB
			previousExport, previousConsume := common.DataExportEnabled, common.LogConsumeEnabled
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB = nil, logDB
			common.DataExportEnabled, common.LogConsumeEnabled = true, true
			common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
			t.Cleanup(func() {
				DB, LOG_DB = previousDB, previousLogDB
				common.DataExportEnabled, common.LogConsumeEnabled = previousExport, previousConsume
				common.SetDatabaseTypes(previousMainType, previousLogType)
			})
			const now int64 = 1800000123
			for index, preset := range []struct{ duration, bucket int64 }{{3600, 300}, {10800, 900}, {18000, 900}} {
				t.Run(strconv.FormatInt(preset.duration, 10), func(t *testing.T) {
					userID := 100 + index
					start := now - preset.duration
					logs := []workspaceUsageLegacyLog{
						{UserId: userID, CreatedAt: start - 1, Type: LogTypeConsume, Quota: 999},
						{UserId: userID, CreatedAt: start, Type: LogTypeConsume, Quota: 10, PromptTokens: 3, CompletionTokens: 7, Content: "private-request", Other: `{"private":"private-diagnostics"}`},
						{UserId: userID, CreatedAt: start + 60, Type: LogTypeConsume, Quota: 20, PromptTokens: 5, CompletionTokens: 11},
						{UserId: userID, CreatedAt: start + preset.bucket, Type: LogTypeConsume, Quota: 30, PromptTokens: 7, CompletionTokens: 13},
						{UserId: userID, CreatedAt: now, Type: LogTypeConsume, Quota: 40, PromptTokens: 11, CompletionTokens: 17},
						{UserId: userID, CreatedAt: now + 1, Type: LogTypeConsume, Quota: 999},
						{UserId: userID, CreatedAt: now, Type: LogTypeError, Quota: 999},
						{UserId: 999, CreatedAt: now, Type: LogTypeConsume, Quota: 999},
					}
					for i := range logs {
						require.NoError(t, logDB.Create(&logs[i]).Error)
					}
					options := WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: start, EndTimestamp: now, UsageBucketSeconds: preset.bucket}
					reads.queries = 0
					result, err := GetUserWorkspaceActivity(context.Background(), userID, options)
					require.NoError(t, err)
					require.NotNil(t, result.Usage)
					assert.Equal(t, 1, reads.queries, "totals and detail must share one bounded aggregation")
					assert.Nil(t, result.Logs)
					usage := result.Usage
					assert.Equal(t, preset.bucket, usage.BucketSeconds)
					assert.Equal(t, start-start%preset.bucket, usage.StartTimestamp)
					assert.Equal(t, now-now%preset.bucket, usage.EndTimestamp)
					assert.Equal(t, []WorkspaceActivityHour{
						{CreatedAt: start - start%preset.bucket, Quota: 30, Count: 2, TokenUsed: 26},
						{CreatedAt: start - start%preset.bucket + preset.bucket, Quota: 30, Count: 1, TokenUsed: 20},
						{CreatedAt: now - now%preset.bucket, Quota: 40, Count: 1, TokenUsed: 28},
					}, usage.Hourly)
					assert.EqualValues(t, 100, usage.Quota)
					assert.EqualValues(t, 4, usage.Count)
					assert.EqualValues(t, 74, usage.TokenUsed)
					encoded, err := common.Marshal(result)
					require.NoError(t, err)
					assert.NotContains(t, string(encoded), "private-")
					assert.NotContains(t, string(encoded), "total_tokens")

					reads.queries = 0
					empty, err := GetUserWorkspaceActivity(context.Background(), 12345, options)
					require.NoError(t, err)
					assert.Empty(t, empty.Usage.Hourly)
					assert.Zero(t, empty.Usage.Count)
					assert.Zero(t, empty.Usage.Quota)
					assert.Zero(t, empty.Usage.TokenUsed)
					assert.Equal(t, 1, reads.queries)
				})
			}
			t.Run("numeric_sums_do_not_overflow_integer_columns", func(t *testing.T) {
				require.NoError(t, logDB.Create(&workspaceUsageLegacyLog{UserId: 500, CreatedAt: now, Type: LogTypeConsume, PromptTokens: 2147483647, CompletionTokens: 2147483647}).Error)
				result, err := GetUserWorkspaceActivity(context.Background(), 500, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: now - 3600, EndTimestamp: now, UsageBucketSeconds: 300})
				require.NoError(t, err)
				assert.EqualValues(t, 4294967294, result.Usage.TokenUsed)
			})
			t.Run("invalid_detail_ranges_are_rejected_without_queries", func(t *testing.T) {
				for _, preset := range []struct{ duration, bucket int64 }{{10800, 300}, {43200, 900}, {3600, 60}} {
					reads.queries = 0
					result, err := GetUserWorkspaceActivity(context.Background(), 100, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: now - preset.duration, EndTimestamp: now, UsageBucketSeconds: preset.bucket})
					require.Error(t, err)
					assert.Nil(t, result)
					assert.Zero(t, reads.queries)
				}
			})
			t.Run("disabled_usage_does_not_query_logs", func(t *testing.T) {
				common.DataExportEnabled = false
				defer func() { common.DataExportEnabled = true }()
				reads.queries = 0
				result, err := GetUserWorkspaceActivity(context.Background(), 100, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: now - 3600, EndTimestamp: now, UsageBucketSeconds: 300})
				require.NoError(t, err)
				assert.Equal(t, &WorkspaceActivityUsage{Enabled: false}, result.Usage)
				assert.Zero(t, reads.queries)
			})
			t.Run("canceled_detail_returns_no_partial_totals", func(t *testing.T) {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				result, err := GetUserWorkspaceActivity(ctx, 100, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: now - 3600, EndTimestamp: now, UsageBucketSeconds: 300})
				require.ErrorIs(t, err, context.Canceled)
				assert.Nil(t, result)
			})
			assert.False(t, logDB.Migrator().HasColumn(&workspaceUsageLegacyLog{}, "total_tokens"))
			assert.True(t, logDB.Migrator().HasIndex(&workspaceUsageLegacyLog{}, "idx_logs_user_created_at_id"))
			var saved []workspaceUsageLegacyLog
			require.NoError(t, logDB.Order("id ASC").Find(&saved).Error)
			assert.Len(t, saved, 25, "usage reads must not create, delete, or backfill logs")
		})
	}
}
