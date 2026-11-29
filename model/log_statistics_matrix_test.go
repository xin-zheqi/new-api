package model

import (
	"context"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLogStatisticsDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, reads := openWorkspaceActivityTestDatabase(t, engine, true)
			require.False(t, db.Migrator().HasTable(&Log{}), "requires an empty dedicated statistics database")
			require.NoError(t, db.AutoMigrate(&Log{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Log{})) })
			previousLogDB, previousMainType, previousLogType := LOG_DB, common.MainDatabaseType(), common.LogDatabaseType()
			LOG_DB = db
			dbType := common.DatabaseTypeSQLite
			if engine == "mysql" {
				dbType = common.DatabaseTypeMySQL
			}
			if engine == "postgres" {
				dbType = common.DatabaseTypePostgreSQL
			}
			common.SetDatabaseTypes(dbType, dbType)
			initCol()
			t.Cleanup(func() {
				LOG_DB = previousLogDB
				common.SetDatabaseTypes(previousMainType, previousLogType)
				initCol()
			})
			const now int64 = 1800000000
			const userID = 7
			logs := []Log{
				{UserId: userID, Username: "operator_one", Type: LogTypeConsume, CreatedAt: now - 120, PromptTokens: 10, CompletionTokens: 20, Quota: 100, TokenName: "primary", ChannelId: 2, Group: "research", ModelName: "gpt-4", RequestId: "historical", UpstreamRequestId: "up-old"},
				{UserId: userID, Username: "operator_one", Type: LogTypeConsume, CreatedAt: now - 60, PromptTokens: 5, CompletionTokens: 6, Other: `{"usage_semantic":"anthropic","cache_tokens":7,"cache_write_tokens":8}`, Quota: 200, TokenName: "primary", ChannelId: 2, Group: "research", ModelName: "claude-4", RequestId: "boundary", UpstreamRequestId: "up-boundary"},
				{UserId: userID, Username: "operator_one", Type: LogTypeConsume, CreatedAt: now, PromptTokens: 7, CompletionTokens: 8, Other: `{"input_tokens_total":30,"cache_tokens":20}`, Quota: 300, TokenName: "secondary", ChannelId: 3, Group: "teaching", ModelName: "gpt-5", RequestId: "latest", UpstreamRequestId: "up-latest"},
				{UserId: userID, Username: "operator_one", Type: LogTypeConsume, CreatedAt: now - 121, PromptTokens: 999, Quota: 9999},
				{UserId: userID, Username: "operator_one", Type: LogTypeConsume, CreatedAt: now + 1, PromptTokens: 999, Quota: 9999},
				{UserId: 8, Username: "operatorXone", Type: LogTypeConsume, CreatedAt: now, PromptTokens: 100, CompletionTokens: 10, Other: `{"cache_tokens":50}`, Quota: 900, TokenName: "primary", ChannelId: 2, Group: "research", ModelName: "gpt-4", RequestId: "other-user", UpstreamRequestId: "up-other"},
				{UserId: userID, Username: "operator_one", Type: LogTypeError, CreatedAt: now, PromptTokens: 999, CompletionTokens: 999, Quota: 999, RequestId: "latest"},
				{UserId: userID, Username: "operator_one", Type: LogTypeTopup, CreatedAt: now, PromptTokens: 999, CompletionTokens: 999, Quota: 999},
			}
			for i := range logs {
				require.NoError(t, createLog(&logs[i]))
			}

			ownedID := userID
			for _, test := range []struct {
				name   string
				filter LogStatFilter
				want   Stat
			}{
				{name: "owned_all", filter: LogStatFilter{UserId: &ownedID}, want: Stat{Quota: 600, Count: 3, Token: 94, Rpm: 2, Tpm: 64}},
				{name: "admin_literal_underscore", filter: LogStatFilter{Username: "operator_one"}, want: Stat{Quota: 600, Count: 3, Token: 94, Rpm: 2, Tpm: 64}},
				{name: "admin_wildcard", filter: LogStatFilter{Username: "operator%"}, want: Stat{Quota: 1500, Count: 4, Token: 204, Rpm: 3, Tpm: 174}},
				{name: "model_wildcard", filter: LogStatFilter{UserId: &ownedID, ModelName: "gpt-%"}, want: Stat{Quota: 400, Count: 2, Token: 68, Rpm: 1, Tpm: 38}},
				{name: "token", filter: LogStatFilter{UserId: &ownedID, TokenName: "primary"}, want: Stat{Quota: 300, Count: 2, Token: 56, Rpm: 1, Tpm: 26}},
				{name: "channel", filter: LogStatFilter{UserId: &ownedID, Channel: 3}, want: Stat{Quota: 300, Count: 1, Token: 38, Rpm: 1, Tpm: 38}},
				{name: "group", filter: LogStatFilter{UserId: &ownedID, Group: "research"}, want: Stat{Quota: 300, Count: 2, Token: 56, Rpm: 1, Tpm: 26}},
				{name: "request_id", filter: LogStatFilter{UserId: &ownedID, RequestId: "latest"}, want: Stat{Quota: 300, Count: 1, Token: 38, Rpm: 1, Tpm: 38}},
				{name: "upstream_request_id", filter: LogStatFilter{UserId: &ownedID, UpstreamRequestId: "up-boundary"}, want: Stat{Quota: 200, Count: 1, Token: 26, Rpm: 1, Tpm: 26}},
				{name: "explicit_consume", filter: LogStatFilter{UserId: &ownedID, Type: LogTypeConsume}, want: Stat{Quota: 600, Count: 3, Token: 94, Rpm: 2, Tpm: 64}},
				{name: "diagnostics", filter: LogStatFilter{UserId: &ownedID, Type: LogTypeError}},
				{name: "non_usage", filter: LogStatFilter{UserId: &ownedID, Type: LogTypeTopup}},
				{name: "no_results", filter: LogStatFilter{UserId: &ownedID, TokenName: "missing"}},
			} {
				t.Run(test.name, func(t *testing.T) {
					test.filter.StartTimestamp, test.filter.EndTimestamp = now-120, now
					reads.queries = 0
					got, err := getLogStatisticsAt(context.Background(), test.filter, now)
					require.NoError(t, err)
					assert.Equal(t, test.want, got)
					if test.filter.Type == LogTypeUnknown || test.filter.Type == LogTypeConsume {
						assert.Equal(t, 1, reads.queries, "totals and rates share a single filtered aggregate")
					} else {
						assert.Zero(t, reads.queries)
					}
				})
			}
			t.Run("historical_selection_does_not_include_current_rates", func(t *testing.T) {
				got, err := getLogStatisticsAt(context.Background(), LogStatFilter{UserId: &ownedID, StartTimestamp: now - 120, EndTimestamp: now - 120}, now)
				require.NoError(t, err)
				assert.Equal(t, Stat{Quota: 100, Count: 1, Token: 30}, got)
			})
			t.Run("cancellation_returns_no_partial_totals", func(t *testing.T) {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				reads.queries = 0
				got, err := getLogStatisticsAt(ctx, LogStatFilter{UserId: &ownedID}, now)
				require.ErrorIs(t, err, context.Canceled)
				assert.Equal(t, Stat{}, got)
				assert.Zero(t, reads.queries)
			})
			t.Run("legacy_tokens_are_pending_until_background_normalization", func(t *testing.T) {
				legacy := Log{UserId: userID, Type: LogTypeConsume, CreatedAt: now, PromptTokens: 5, CompletionTokens: 10, Other: `{"claude":true,"cache_tokens":100}`, RequestId: "pending-legacy"}
				require.NoError(t, db.Create(&legacy).Error)
				filter := LogStatFilter{UserId: &ownedID, RequestId: legacy.RequestId}
				reads.queries = 0
				stat, err := getLogStatisticsAt(context.Background(), filter, now)
				require.NoError(t, err)
				assert.Equal(t, Stat{Count: 1, Rpm: 1, TokenPending: true, TpmPending: true}, stat)
				assert.Equal(t, 1, reads.queries)
				completeLogTokenBackfill(t, db)
				stat, err = getLogStatisticsAt(context.Background(), filter, now)
				require.NoError(t, err)
				assert.Equal(t, Stat{Count: 1, Rpm: 1, Token: 115, Tpm: 115}, stat)
			})
		})
	}
}
