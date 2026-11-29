package model

import (
	"context"
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestLogTotalTokensMigrationMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		for _, separate := range []bool{false, true} {
			for _, upgrade := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/separate=%t/upgrade=%t", engine, separate, upgrade), func(t *testing.T) {
					db, _ := openWorkspaceActivityTestDatabase(t, engine, separate)
					require.False(t, db.Migrator().HasTable(&Log{}), "requires an empty dedicated log statistics test database")
					previousDB, previousLogDB := DB, LOG_DB
					previousMaster := common.IsMasterNode
					mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
					DB, LOG_DB, common.IsMasterNode = db, db, true
					common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
					initCol()
					t.Cleanup(func() {
						assert.NoError(t, db.Migrator().DropTable(&Log{}))
						DB, LOG_DB, common.IsMasterNode = previousDB, previousLogDB, previousMaster
						common.SetDatabaseTypes(mainType, logType)
						initCol()
					})
					fixtures := []workspaceActivityLegacyLog{
						{UserId: 7, Username: "researcher", CreatedAt: 1800000000, Type: LogTypeConsume, PromptTokens: 100, CompletionTokens: 20, Quota: 75, Other: `{"cache_tokens":80}`, RequestId: "openai-cached"},
						{UserId: 7, Username: "researcher", CreatedAt: 1800000001, Type: LogTypeConsume, PromptTokens: 10, CompletionTokens: 20, Quota: 55, Other: `{"claude":true,"cache_tokens":80,"cache_creation_tokens":15}`, RequestId: "claude-cached"},
						{UserId: 8, Username: "other-user", CreatedAt: 1800000002, Type: LogTypeError, Content: "untouched response body", Other: `{broken`, RequestId: "legacy-error"},
					}
					var oldIndexes map[string]workspaceActivityDatabaseIndex
					if upgrade {
						// Use the frozen released schema, not the current Log tags.
						require.NoError(t, db.AutoMigrate(&workspaceActivityLegacyLog{}))
						require.NoError(t, db.Create(&fixtures).Error)
						oldIndexes = workspaceActivityDatabaseIndexes(t, db, "logs")
					}
					for startup := 0; startup < 2; startup++ {
						if separate {
							require.NoError(t, migrateLOGDB())
						} else {
							// InitDB creates the shared Log schema before InitLogDB.
							require.NoError(t, db.AutoMigrate(&Log{}))
							t.Setenv("LOG_SQL_DSN", "")
							require.NoError(t, InitLogDB())
						}
					}
					if upgrade {
						var pending int64
						require.NoError(t, db.Model(&Log{}).Where("total_tokens IS NULL").Count(&pending).Error)
						assert.EqualValues(t, len(fixtures), pending, "startup must leave historical backfill for the background worker")
					}
					completeLogTokenBackfill(t, db)
					indexes := workspaceActivityDatabaseIndexes(t, db, "logs")
					assert.Equal(t, workspaceActivityDatabaseIndex{Columns: []string{"total_tokens", "id"}}, indexes["idx_logs_total_tokens_id"])
					if upgrade {
						var preserved []workspaceActivityLegacyLog
						require.NoError(t, db.Order("id ASC").Find(&preserved).Error)
						assert.Equal(t, fixtures, preserved, "migration must preserve all existing fields")
						currentIndexes := workspaceActivityDatabaseIndexes(t, db, "logs")
						for name, index := range oldIndexes {
							assert.Equal(t, index, currentIndexes[name], "existing index %s must be preserved", name)
						}
						var logs []Log
						require.NoError(t, db.Order("id ASC").Find(&logs).Error)
						require.Len(t, logs, 3)
						for index, want := range []int64{120, 125, 0} {
							require.NotNil(t, logs[index].TotalTokens)
							assert.Equal(t, want, *logs[index].TotalTokens)
						}
					}
					newLog := Log{Type: LogTypeConsume, PromptTokens: 5, CompletionTokens: 8, Other: `{"usage_semantic":"anthropic","cache_tokens":20,"cache_write_tokens":10}`}
					require.NoError(t, createLog(&newLog))
					var saved Log
					require.NoError(t, db.First(&saved, newLog.Id).Error)
					require.NotNil(t, saved.TotalTokens)
					assert.Equal(t, int64(43), *saved.TotalTokens)
					assert.NotEmpty(t, saved.RequestId)
					// An old replica can still write a row during a rolling upgrade.
					// The background worker finds it without requiring a restart.
					legacyTail := workspaceActivityLegacyLog{Type: LogTypeConsume, PromptTokens: 7, CompletionTokens: 3, Other: `{"claude":true,"cache_tokens":20}`}
					require.NoError(t, db.Create(&legacyTail).Error)
					completeLogTokenBackfill(t, db)
					var migratedTail Log
					require.NoError(t, db.First(&migratedTail, legacyTail.Id).Error)
					require.NotNil(t, migratedTail.TotalTokens)
					assert.Equal(t, int64(30), *migratedTail.TotalTokens)
				})
			}
		}
	}
}

func TestLogTokenMigrationResumesCommittedBatch(t *testing.T) {
	db, _ := openWorkspaceActivityTestDatabase(t, "sqlite", false)
	require.NoError(t, db.AutoMigrate(&Log{}))
	// One more row than a batch proves bounded work and resuming after a
	// process exit without a transaction spanning the historical log table.
	logs := make([]Log, 201)
	for index := range logs {
		logs[index] = Log{Type: LogTypeConsume, PromptTokens: 2, CompletionTokens: 3, Other: `{"claude":true,"cache_tokens":5}`}
	}
	require.NoError(t, db.Create(&logs).Error)
	done, err := backfillLogTotalTokensBatch(db)
	require.NoError(t, err)
	assert.False(t, done)
	var pending int64
	require.NoError(t, db.Model(&Log{}).Where("total_tokens IS NULL").Count(&pending).Error)
	assert.Equal(t, int64(1), pending)
	completeLogTokenBackfill(t, db)
	completeLogTokenBackfill(t, db)
	var total int64
	require.NoError(t, db.Model(&Log{}).Select("SUM(total_tokens)").Scan(&total).Error)
	assert.Equal(t, int64(2010), total)
	require.NoError(t, db.Model(&Log{}).Where("total_tokens IS NULL").Count(&pending).Error)
	assert.Zero(t, pending)
	// Simulate an old replica allocating a smaller ID but committing after
	// newer rows. A high-water cursor would permanently miss this row.
	newer := Log{Id: 500, Type: LogTypeConsume, PromptTokens: 3, CompletionTokens: 4}
	require.NoError(t, db.Create(&newer).Error)
	completeLogTokenBackfill(t, db)
	delayed := Log{Id: 450, Type: LogTypeConsume, PromptTokens: 2, CompletionTokens: 3, Other: `{"claude":true,"cache_tokens":10}`}
	require.NoError(t, db.Create(&delayed).Error)
	completeLogTokenBackfill(t, db)
	var saved Log
	require.NoError(t, db.First(&saved, delayed.Id).Error)
	require.NotNil(t, saved.TotalTokens)
	assert.EqualValues(t, 15, *saved.TotalTokens)
}

func completeLogTokenBackfill(t *testing.T, db *gorm.DB) {
	t.Helper()
	for batch := 0; batch < 10; batch++ {
		done, err := backfillLogTotalTokensBatch(db)
		require.NoError(t, err)
		if done {
			return
		}
	}
	t.Fatal("fixture backfill did not finish within its bounded number of pages")
}

func TestLogTotalTokenBackfillReplicaAndCancellationDoNotQuery(t *testing.T) {
	previousRole, previousLogDB := common.IsMasterNode, LOG_DB
	t.Cleanup(func() { common.IsMasterNode, LOG_DB = previousRole, previousLogDB })
	LOG_DB = nil
	common.IsMasterNode = false
	RunLogTotalTokenBackfill(context.Background())
	common.IsMasterNode = true
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	RunLogTotalTokenBackfill(ctx)
}

func TestLogTokenBackfillFindsOutOfOrderCommits(t *testing.T) {
	for _, engine := range []string{"mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, engine, true)
			require.NoError(t, db.AutoMigrate(&Log{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Log{})) })
			connection, err := db.DB()
			require.NoError(t, err)
			connection.SetMaxOpenConns(3)
			tx := db.Begin()
			require.NoError(t, tx.Error)
			t.Cleanup(func() { _ = tx.Rollback().Error })
			// Legacy replicas omit the new numeric column. A smaller allocated ID
			// can remain uncommitted while a newer row is already normalized.
			delayed := Log{Type: LogTypeConsume, PromptTokens: 2, CompletionTokens: 3, Other: `{"claude":true,"cache_tokens":10}`}
			require.NoError(t, tx.Create(&delayed).Error)
			newer := Log{Type: LogTypeConsume, PromptTokens: 4, CompletionTokens: 5}
			require.NoError(t, db.Create(&newer).Error)
			require.Greater(t, newer.Id, delayed.Id)
			completeLogTokenBackfill(t, db)
			var saved Log
			require.NoError(t, db.First(&saved, newer.Id).Error)
			require.NotNil(t, saved.TotalTokens)
			assert.EqualValues(t, 9, *saved.TotalTokens)
			require.NoError(t, tx.Commit().Error)
			completeLogTokenBackfill(t, db)
			saved = Log{}
			require.NoError(t, db.First(&saved, delayed.Id).Error)
			require.NotNil(t, saved.TotalTokens)
			assert.EqualValues(t, 15, *saved.TotalTokens)
		})
	}
}
