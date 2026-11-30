package model

import (
	"context"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/clickhouse"
	"gorm.io/gorm"
)

func TestWorkspaceDetailedUsageClickHouse(t *testing.T) {
	dsn := os.Getenv("TEST_CLICKHOUSE_DSN")
	if dsn == "" {
		t.Skip("TEST_CLICKHOUSE_DSN is not configured; ClickHouse verification was not run")
	}
	db, err := gorm.Open(clickhouse.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	require.False(t, db.Migrator().HasTable(&Log{}), "requires an empty dedicated test database")
	// Only the established numeric log columns are required by this read path.
	require.NoError(t, db.Exec("CREATE TABLE logs (id UInt64, user_id Int64, created_at Int64, type Int32, quota Int64, prompt_tokens Int64, completion_tokens Int64) ENGINE = MergeTree ORDER BY (user_id, created_at, id)").Error)
	previousDB, previousLogDB := DB, LOG_DB
	previousExport, previousConsume := common.DataExportEnabled, common.LogConsumeEnabled
	previousLogType := common.LogDatabaseType()
	DB, LOG_DB = nil, db
	common.DataExportEnabled, common.LogConsumeEnabled = true, true
	common.SetLogDatabaseType(common.DatabaseTypeClickHouse)
	t.Cleanup(func() {
		assert.NoError(t, db.Exec("DROP TABLE logs").Error)
		assert.NoError(t, connection.Close())
		DB, LOG_DB = previousDB, previousLogDB
		common.DataExportEnabled, common.LogConsumeEnabled = previousExport, previousConsume
		common.SetLogDatabaseType(previousLogType)
	})
	var version string
	require.NoError(t, db.Raw("SELECT version()").Scan(&version).Error)
	t.Logf("ClickHouse %s", version)
	const now int64 = 1800000123
	const start = now - 3600
	for _, entry := range []workspaceUsageLegacyLog{
		{UserId: 7, CreatedAt: start - 1, Type: LogTypeConsume, Quota: 999},
		{UserId: 7, CreatedAt: start, Type: LogTypeConsume, Quota: 10, PromptTokens: 10, CompletionTokens: 20},
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, Quota: 20, PromptTokens: 20, CompletionTokens: 30},
		{UserId: 7, CreatedAt: now + 1, Type: LogTypeConsume, Quota: 999},
		{UserId: 7, CreatedAt: now, Type: LogTypeError, Quota: 999},
		{UserId: 8, CreatedAt: now, Type: LogTypeConsume, Quota: 999},
	} {
		require.NoError(t, db.Select("UserId", "CreatedAt", "Type", "Quota", "PromptTokens", "CompletionTokens").Create(&entry).Error)
	}
	result, err := GetUserWorkspaceActivity(context.Background(), 7, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: start, EndTimestamp: now, UsageBucketSeconds: 300})
	require.NoError(t, err)
	require.NotNil(t, result.Usage)
	assert.Equal(t, []WorkspaceActivityHour{
		{CreatedAt: start - start%300, Quota: 10, Count: 1, TokenUsed: 30},
		{CreatedAt: now - now%300, Quota: 20, Count: 1, TokenUsed: 50},
	}, result.Usage.Hourly)
	assert.EqualValues(t, 30, result.Usage.Quota)
	assert.EqualValues(t, 2, result.Usage.Count)
	assert.EqualValues(t, 80, result.Usage.TokenUsed)
}
