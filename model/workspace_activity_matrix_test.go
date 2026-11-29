package model

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type workspaceActivityReadCounter struct {
	logger.Interface
	queries int
}

func (counter *workspaceActivityReadCounter) Trace(ctx context.Context, begin time.Time, statement func() (string, int64), err error) {
	counter.queries++
	counter.Interface.Trace(ctx, begin, statement, err)
}

func openWorkspaceActivityTestDatabase(t *testing.T, engine string, logDatabase bool) (*gorm.DB, *workspaceActivityReadCounter) {
	t.Helper()
	var dialector gorm.Dialector
	environment := "TEST_MYSQL_DSN"
	if engine == "postgres" {
		environment = "TEST_POSTGRES_DSN"
	}
	if logDatabase {
		environment += "_LOG"
	}
	switch engine {
	case "mysql", "postgres":
		dsn := os.Getenv(environment)
		if dsn == "" {
			t.Skip(environment + " is not configured; this database verification was not run")
		}
		if engine == "mysql" {
			dialector = mysql.Open(dsn)
		} else {
			dialector = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
		}
	default:
		dialector = sqlite.Open(filepath.Join(t.TempDir(), "activity.db"))
	}
	counter := &workspaceActivityReadCounter{Interface: logger.Default.LogMode(logger.Silent)}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: counter})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	t.Cleanup(func() { assert.NoError(t, connection.Close()) })
	versionQuery := "SELECT version()"
	if engine == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("Database %s, separate log database=%t: %s", engine, logDatabase, version)
	return db, counter
}

func TestWorkspaceActivityDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, usageReads := openWorkspaceActivityTestDatabase(t, engine, false)
			logDB, logReads := openWorkspaceActivityTestDatabase(t, engine, true)
			require.False(t, db.Migrator().HasTable(&QuotaData{}), "requires an empty dedicated activity database")
			require.False(t, logDB.Migrator().HasTable(&Log{}), "requires an empty separate log database")
			require.NoError(t, db.AutoMigrate(&QuotaData{}))
			require.NoError(t, logDB.AutoMigrate(&Log{}))
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&QuotaData{}))
				assert.NoError(t, logDB.Migrator().DropTable(&Log{}))
			})
			previousDB, previousLogDB, previousExport := DB, LOG_DB, common.DataExportEnabled
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB, LOG_DB, common.DataExportEnabled = db, logDB, true
			common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
			initCol()
			t.Cleanup(func() {
				DB, LOG_DB, common.DataExportEnabled = previousDB, previousLogDB, previousExport
				common.SetDatabaseTypes(previousMainType, previousLogType)
				initCol()
			})
			const now int64 = 1800000123
			const hour int64 = 1800000000
			const userID = 41
			const otherUserID = 42
			const boundaryUserID = 43
			options := WorkspaceActivityOptions{Logs: true, Usage: true, Now: now, StartTimestamp: hour - 30*24*3600, EndTimestamp: hour}
			logs := []Log{
				{UserId: userID, CreatedAt: now - 604801, Type: LogTypeConsume, RequestId: "too-old"},
				{UserId: userID, CreatedAt: now - 604800, Type: LogTypeConsume, RequestId: "oldest-visible"},
				{UserId: userID, CreatedAt: now - 5, Type: LogTypeConsume, RequestId: "sixth-recent"},
				{UserId: userID, CreatedAt: now - 4, Type: LogTypeError, RequestId: "retried-request", ModelName: "failed-attempt"},
				{UserId: userID, CreatedAt: now - 3, Type: LogTypeConsume, RequestId: "retried-request", ModelName: "successful-retry", Quota: 12},
				{UserId: userID, CreatedAt: now - 2, Type: LogTypeConsume, RequestId: "third-recent", Quota: 20},
				{UserId: userID, CreatedAt: now - 1, Type: LogTypeError, RequestId: "second-recent", Content: "private-error-response", Other: `{"admin_info":{"private":"private-diagnostics"}}`},
				{UserId: userID, CreatedAt: now, Type: LogTypeConsume, RequestId: "latest", TokenName: "teaching-token", Quota: 30, PromptTokens: 10, CompletionTokens: 20, UseTime: 2, IsStream: true},
				{UserId: userID, CreatedAt: now + 1, Type: LogTypeConsume, RequestId: "future-record"},
				{UserId: userID, CreatedAt: now, Type: LogTypeLogin, RequestId: "login-record"},
				{UserId: otherUserID, CreatedAt: now, Type: LogTypeConsume, RequestId: "other-user-request"},
				{UserId: boundaryUserID, CreatedAt: now - 604801, Type: LogTypeConsume, RequestId: "boundary-too-old"},
				{UserId: boundaryUserID, CreatedAt: now - 604800, Type: LogTypeError, RequestId: "inclusive-start"},
				{UserId: boundaryUserID, CreatedAt: now, Type: LogTypeConsume, RequestId: "inclusive-end"},
				{UserId: boundaryUserID, CreatedAt: now + 1, Type: LogTypeConsume, RequestId: "boundary-future"},
			}
			for i := range logs {
				require.NoError(t, logDB.Create(&logs[i]).Error)
			}
			var quotas []QuotaData
			// A rolling 30-day interval includes both partial boundary hours.
			for offset := int64(0); offset <= 30*24; offset++ {
				quotas = append(quotas, QuotaData{UserID: userID, CreatedAt: hour - offset*3600, ModelName: "research-model", Count: 1, Quota: 10, TokenUsed: 100})
			}
			quotas = append(quotas,
				QuotaData{UserID: userID, CreatedAt: hour, ModelName: "another-model", UseGroup: "other-group", NodeName: "replica", TokenID: 5, ChannelID: 7, Count: 2, Quota: 20, TokenUsed: 200},
				QuotaData{UserID: userID, CreatedAt: hour, ModelName: "third-model", Count: 3, Quota: 30, TokenUsed: 300},
				QuotaData{UserID: userID, CreatedAt: hour - 721*3600, Count: 99, Quota: 9999, TokenUsed: 9999},
				QuotaData{UserID: userID, CreatedAt: hour + 3600, Count: 99, Quota: 9999, TokenUsed: 9999},
				QuotaData{UserID: otherUserID, CreatedAt: hour, Count: 50, Quota: 5000, TokenUsed: 5000},
			)
			for i := range quotas {
				require.NoError(t, db.Create(&quotas[i]).Error)
			}
			var beforeLogs []Log
			var beforeQuotas []QuotaData
			require.NoError(t, logDB.Order("id ASC").Find(&beforeLogs).Error)
			require.NoError(t, db.Order("id ASC").Find(&beforeQuotas).Error)

			t.Run("bounded_projections_and_hourly_aggregation", func(t *testing.T) {
				usageReads.queries, logReads.queries = 0, 0
				result, err := GetUserWorkspaceActivity(context.Background(), userID, options)
				require.NoError(t, err)
				require.NotNil(t, result.Logs)
				require.Len(t, result.Logs.Items, 5)
				assert.Equal(t, []WorkspaceActivityLog{
					{CreatedAt: now, Type: LogTypeConsume, RequestId: "latest", TokenName: "teaching-token", Quota: 30, PromptTokens: 10, CompletionTokens: 20, UseTime: 2, IsStream: true},
					{CreatedAt: now - 1, Type: LogTypeError, RequestId: "second-recent"},
					{CreatedAt: now - 2, Type: LogTypeConsume, RequestId: "third-recent", Quota: 20},
					{CreatedAt: now - 3, Type: LogTypeConsume, RequestId: "retried-request", ModelName: "successful-retry", Quota: 12},
					{CreatedAt: now - 4, Type: LogTypeError, RequestId: "retried-request", ModelName: "failed-attempt"},
				}, result.Logs.Items)
				require.NotNil(t, result.Usage)
				require.True(t, result.Usage.Enabled)
				require.Len(t, result.Usage.Hourly, 721)
				assert.EqualValues(t, 7260, result.Usage.Quota)
				assert.EqualValues(t, 726, result.Usage.Count)
				assert.EqualValues(t, 72600, result.Usage.TokenUsed)
				assert.Equal(t, WorkspaceActivityHour{CreatedAt: hour - 720*3600, Quota: 10, Count: 1, TokenUsed: 100}, result.Usage.Hourly[0])
				assert.Equal(t, WorkspaceActivityHour{CreatedAt: hour, Quota: 60, Count: 6, TokenUsed: 600}, result.Usage.Hourly[720])
				assert.Equal(t, 1, logReads.queries, "a preview must not count all matching logs")
				assert.Equal(t, 1, usageReads.queries, "hourly totals and chart must share one database aggregation")
				encoded, err := common.Marshal(result)
				require.NoError(t, err)
				for _, hidden := range []string{"private-", "other-user", "future-record", "login-record", "sixth-recent", "admin_info", "content", "user_id", "channel_id", "node_name"} {
					assert.NotContains(t, string(encoded), hidden)
				}
			})

			t.Run("25_hour_day_remains_bounded_and_oversized_range_is_rejected", func(t *testing.T) {
				dayOptions := options
				dayOptions.Logs = false
				dayOptions.StartTimestamp = hour - 25*3600
				usageReads.queries, logReads.queries = 0, 0
				result, err := GetUserWorkspaceActivity(context.Background(), userID, dayOptions)
				require.NoError(t, err)
				require.Len(t, result.Usage.Hourly, 26)
				assert.EqualValues(t, 310, result.Usage.Quota)
				assert.EqualValues(t, 31, result.Usage.Count)
				assert.EqualValues(t, 3100, result.Usage.TokenUsed)
				assert.Equal(t, dayOptions.StartTimestamp, result.Usage.StartTimestamp)
				assert.Equal(t, hour, result.Usage.EndTimestamp)
				assert.Equal(t, 1, usageReads.queries)
				assert.Zero(t, logReads.queries)
				dayOptions.StartTimestamp = hour - 721*3600
				usageReads.queries, logReads.queries = 0, 0
				result, err = GetUserWorkspaceActivity(context.Background(), userID, dayOptions)
				require.Error(t, err)
				assert.Nil(t, result)
				assert.Zero(t, usageReads.queries)
				assert.Zero(t, logReads.queries)
			})

			t.Run("log_window_includes_boundaries_only", func(t *testing.T) {
				result, err := GetUserWorkspaceActivity(context.Background(), boundaryUserID, WorkspaceActivityOptions{Logs: true, Now: now})
				require.NoError(t, err)
				assert.Equal(t, []WorkspaceActivityLog{{CreatedAt: now, Type: LogTypeConsume, RequestId: "inclusive-end"}, {CreatedAt: now - 604800, Type: LogTypeError, RequestId: "inclusive-start"}}, result.Logs.Items)
				assert.Nil(t, result.Usage)
			})

			t.Run("other_account_and_empty_account", func(t *testing.T) {
				result, err := GetUserWorkspaceActivity(context.Background(), otherUserID, options)
				require.NoError(t, err)
				require.Len(t, result.Logs.Items, 1)
				assert.Equal(t, "other-user-request", result.Logs.Items[0].RequestId)
				assert.EqualValues(t, 50, result.Usage.Count)
				result, err = GetUserWorkspaceActivity(context.Background(), 999, options)
				require.NoError(t, err)
				assert.Equal(t, []WorkspaceActivityLog{}, result.Logs.Items)
				assert.Equal(t, []WorkspaceActivityHour{}, result.Usage.Hourly)
				assert.Zero(t, result.Usage.Quota)
				assert.Zero(t, result.Usage.Count)
				assert.Zero(t, result.Usage.TokenUsed)
			})

			t.Run("unrequested_or_disabled_sections_do_not_query", func(t *testing.T) {
				usageReads.queries, logReads.queries = 0, 0
				result, err := GetUserWorkspaceActivity(context.Background(), userID, WorkspaceActivityOptions{Logs: true, Now: now})
				require.NoError(t, err)
				assert.Nil(t, result.Usage)
				assert.Equal(t, 1, logReads.queries)
				assert.Zero(t, usageReads.queries)
				usageReads.queries, logReads.queries = 0, 0
				common.DataExportEnabled = false
				t.Cleanup(func() { common.DataExportEnabled = true })
				disabledOptions := options
				disabledOptions.Logs = false
				result, err = GetUserWorkspaceActivity(context.Background(), userID, disabledOptions)
				require.NoError(t, err)
				assert.Equal(t, &WorkspaceActivityUsage{Enabled: false}, result.Usage)
				assert.Nil(t, result.Logs)
				assert.Zero(t, usageReads.queries)
				assert.Zero(t, logReads.queries)
			})

			t.Run("canceled_request_returns_no_partial_result", func(t *testing.T) {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				result, err := GetUserWorkspaceActivity(ctx, userID, options)
				require.ErrorIs(t, err, context.Canceled)
				assert.Nil(t, result)
			})

			var afterLogs []Log
			var afterQuotas []QuotaData
			require.NoError(t, logDB.Order("id ASC").Find(&afterLogs).Error)
			require.NoError(t, db.Order("id ASC").Find(&afterQuotas).Error)
			assert.Equal(t, beforeLogs, afterLogs, "previewing logs must not modify existing records")
			assert.Equal(t, beforeQuotas, afterQuotas, "previewing usage must not flush or reset any quota data")
			assert.True(t, db.Migrator().HasIndex(&QuotaData{}, "UserID"))
			assert.True(t, logDB.Migrator().HasIndex(&Log{}, "idx_user_id_id"))
		})
	}
}
