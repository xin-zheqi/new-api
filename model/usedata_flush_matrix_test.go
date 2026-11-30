package model

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestQuotaDataFlushDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
			require.False(t, db.Migrator().HasTable(&QuotaData{}), "requires an isolated database")
			require.NoError(t, db.AutoMigrate(&QuotaData{}))
			previousDB, previousCache := DB, CacheQuotaData
			DB, CacheQuotaData = db, make(map[string]*QuotaData)
			t.Cleanup(func() {
				DB, CacheQuotaData = previousDB, previousCache
				assert.NoError(t, db.Migrator().DropTable(&QuotaData{}))
			})
			params := QuotaDataLogParams{UserID: 41, Username: "alice", ModelName: "model-a", CreatedAt: 3661, UseGroup: "research", TokenID: 12, ChannelID: 13, NodeName: "node-a", Quota: 20, TokenUsed: 30}
			LogQuotaData(params)
			SaveQuotaDataCache()
			// A request that arrives during a database call must be accepted
			// immediately and belong to the next flush, without being cleared.
			LogQuotaData(params)
			arrived := false
			require.NoError(t, db.Callback().Query().Before("gorm:query").Register("audit:request_during_flush", func(tx *gorm.DB) {
				if tx.Statement.Table != "quota_data" || arrived {
					return
				}
				arrived = true
				if assert.True(t, CacheQuotaDataLock.TryLock(), "database I/O must not block request-side accounting") {
					CacheQuotaDataLock.Unlock()
					LogQuotaData(params)
				}
			}))
			SaveQuotaDataCache()
			require.NoError(t, db.Callback().Query().Remove("audit:request_during_flush"))
			require.True(t, arrived)
			SaveQuotaDataCache()
			var rows []QuotaData
			require.NoError(t, db.Find(&rows).Error)
			require.Len(t, rows, 1)
			assert.Equal(t, 3, rows[0].Count)
			assert.Equal(t, 60, rows[0].Quota)
			assert.Equal(t, 90, rows[0].TokenUsed)

			for _, operation := range []string{"query", "create", "update"} {
				t.Run("retry_after_"+operation+"_failure", func(t *testing.T) {
					current := params
					current.NodeName = operation
					if operation == "update" {
						LogQuotaData(current)
						SaveQuotaDataCache()
					}
					LogQuotaData(current)
					callback := db.Callback().Query()
					if operation == "create" {
						callback = db.Callback().Create()
					} else if operation == "update" {
						callback = db.Callback().Update()
					}
					require.NoError(t, callback.Before("gorm:"+operation).Register("audit:reject_flush", func(tx *gorm.DB) {
						tx.AddError(errors.New("deterministic database failure before write"))
					}))
					SaveQuotaDataCache()
					require.NoError(t, callback.Remove("audit:reject_flush"))
					LogQuotaData(current)
					SaveQuotaDataCache()
					// Repeated empty flushes must not replay a successful write.
					SaveQuotaDataCache()
					var got []QuotaData
					require.NoError(t, db.Where("node_name = ?", current.NodeName).Find(&got).Error)
					require.Len(t, got, 1)
					expected := 2
					if operation == "update" {
						expected++
					}
					assert.Equal(t, expected, got[0].Count)
					assert.Equal(t, expected*current.Quota, got[0].Quota)
					assert.Equal(t, expected*current.TokenUsed, got[0].TokenUsed)
					assert.Equal(t, current.UserID, got[0].UserID)
					assert.Equal(t, current.TokenID, got[0].TokenID)
					assert.Equal(t, current.ChannelID, got[0].ChannelID)
				})
			}

			t.Run("duplicate_dimensions_apply_delta_once", func(t *testing.T) {
				current := params
				current.UserID = 42
				current.Username = "duplicate-user"
				rows := []QuotaData{
					{UserID: current.UserID, Username: current.Username, ModelName: current.ModelName, CreatedAt: 3600, UseGroup: current.UseGroup, TokenID: current.TokenID, ChannelID: current.ChannelID, NodeName: current.NodeName, Count: 3, Quota: 60, TokenUsed: 90},
					{UserID: current.UserID, Username: current.Username, ModelName: current.ModelName, CreatedAt: 3600, UseGroup: current.UseGroup, TokenID: current.TokenID, ChannelID: current.ChannelID, NodeName: current.NodeName, Count: 5, Quota: 100, TokenUsed: 150},
				}
				require.NoError(t, db.Create(&rows).Error)
				LogQuotaData(current)
				SaveQuotaDataCache()
				got, err := GetQuotaDataByUserId(current.UserID, 3600, 3600)
				require.NoError(t, err)
				require.Len(t, got, 1)
				assert.Equal(t, 9, got[0].Count)
				assert.Equal(t, 180, got[0].Quota)
				assert.Equal(t, 270, got[0].TokenUsed)
			})
		})
	}
}
