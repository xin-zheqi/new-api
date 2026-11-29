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

func TestLogStatisticsClickHouse(t *testing.T) {
	dsn := os.Getenv("TEST_CLICKHOUSE_DSN")
	if dsn == "" {
		t.Skip("TEST_CLICKHOUSE_DSN is not configured; ClickHouse verification was not run")
	}
	db, err := gorm.Open(clickhouse.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	previousLogDB, previousLogType := LOG_DB, common.LogDatabaseType()
	LOG_DB = db
	common.SetLogDatabaseType(common.DatabaseTypeClickHouse)
	initCol()
	t.Cleanup(func() {
		assert.NoError(t, db.Exec("DROP TABLE IF EXISTS logs").Error)
		assert.NoError(t, connection.Close())
		LOG_DB = previousLogDB
		common.SetLogDatabaseType(previousLogType)
		initCol()
	})
	var version string
	require.NoError(t, db.Raw("SELECT version()").Scan(&version).Error)
	t.Logf("ClickHouse %s", version)
	require.False(t, db.Migrator().HasTable(&Log{}), "requires an empty dedicated test database")
	require.NoError(t, migrateLOGDB())
	require.NoError(t, migrateLOGDB())
	const now int64 = 1800000000
	logs := []Log{
		{Type: LogTypeConsume, PromptTokens: 100, CompletionTokens: 20, Other: `{"cache_tokens":80}`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{"usage_semantic":"anthropic","cache_tokens":80,"cache_write_tokens":15}`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{"claude":true,"cache_creation_tokens":15,"cache_creation_tokens_5m":5,"cache_creation_tokens_1h":10}`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{"input_tokens_total":100,"claude":true,"cache_tokens":80}`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{broken`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{"input_tokens_total":null}`},
		{Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Other: `{"claude":true,"cache_creation_tokens":20,"cache_creation_tokens_5m":5,"cache_creation_tokens_1h":7}`},
		{Type: LogTypeError, PromptTokens: 900, CompletionTokens: 900},
	}
	var expected int64
	for index := range logs {
		logs[index].CreatedAt = now
		logs[index].UserId = 7
		logs[index].ModelName = "research-model"
		logs[index].Quota = 5
		require.NoError(t, createLog(&logs[index]))
		if logs[index].Type == LogTypeConsume {
			expected += normalizedLogTotalTokens(logs[index].PromptTokens, logs[index].CompletionTokens, logs[index].Other)
		}
	}
	userID := 7
	stat, err := getLogStatisticsAt(context.Background(), LogStatFilter{UserId: &userID, ModelName: "research-model", StartTimestamp: now - 1, EndTimestamp: now + 1}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(7), stat.Count)
	assert.EqualValues(t, 520, expected)
	assert.Equal(t, expected, stat.Token)
	assert.EqualValues(t, expected, stat.Tpm)
	assert.Equal(t, 7, stat.Rpm)
	assert.Equal(t, 35, stat.Quota)
}
