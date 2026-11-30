package service

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestTaskTokenQueryDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			var dialector gorm.Dialector
			switch engine {
			case "mysql":
				dsn := os.Getenv("TEST_TASK_TOKEN_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_TASK_TOKEN_MYSQL_DSN is not set")
				}
				dialector = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_TASK_TOKEN_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_TASK_TOKEN_POSTGRES_DSN is not set")
				}
				dialector = postgres.Open(dsn)
			default:
				dialector = sqlite.Open(":memory:")
			}
			db, err := gorm.Open(dialector, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			tables := []any{&model.Token{}, &model.User{}, &model.Channel{}, &model.Log{}, &model.Midjourney{}}
			for _, table := range tables {
				require.False(t, db.Migrator().HasTable(table), "requires an empty dedicated database")
			}
			require.NoError(t, db.AutoMigrate(tables...))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(tables...)) })
			previousDB, previousLogDB := model.DB, model.LOG_DB
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis, previousBatch, previousExport := common.RedisEnabled, common.BatchUpdateEnabled, common.DataExportEnabled
			model.DB, model.LOG_DB = db, db
			common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
			common.RedisEnabled, common.BatchUpdateEnabled, common.DataExportEnabled = false, false, false
			t.Cleanup(func() {
				model.DB, model.LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMainType, previousLogType)
				common.RedisEnabled, common.BatchUpdateEnabled, common.DataExportEnabled = previousRedis, previousBatch, previousExport
			})

			for i, tc := range []struct {
				name, period                    string
				delta, remain, used, periodUsed int
				emptyKey, deleted, failedRead   bool
			}{
				{name: "charge", delta: 20, remain: 80, used: 60},
				{name: "refund", delta: -20, remain: 120, used: 20},
				{name: "period_charge", period: model.QuotaPeriodDay, delta: 20, remain: 100, used: 40, periodUsed: 60},
				{name: "period_refund", period: model.QuotaPeriodDay, delta: -20, remain: 100, used: 40, periodUsed: 20},
				{name: "empty_key", delta: 20, remain: 100, used: 40, emptyKey: true},
				{name: "deleted_token", delta: 20, remain: 100, used: 40, deleted: true},
				{name: "failed_read", delta: 20, remain: 100, used: 40, failedRead: true},
			} {
				t.Run(tc.name, func(t *testing.T) {
					token := model.Token{Id: i + 1, Key: tc.name, Name: tc.name, RemainQuota: 100, UsedQuota: 40, QuotaPeriod: tc.period, QuotaPeriodLimit: 100, QuotaPeriodUsed: 40, QuotaPeriodStart: model.QuotaPeriodStart(model.QuotaPeriodDay, time.Now())}
					if tc.emptyKey {
						token.Key = ""
					}
					require.NoError(t, db.Create(&token).Error)
					t.Cleanup(func() { assert.NoError(t, db.Unscoped().Delete(&token).Error) })
					if tc.deleted {
						require.NoError(t, db.Delete(&token).Error)
					}
					queries := 0
					require.NoError(t, db.Callback().Query().Before("gorm:query").Register("task-token:count", func(tx *gorm.DB) {
						if tx.Statement.Table == "tokens" {
							queries++
							if tc.failedRead {
								tx.AddError(errors.New("token read unavailable"))
							}
						}
					}))
					task := &model.Task{TaskID: tc.name, PrivateData: model.TaskPrivateData{TokenId: token.Id}}
					taskAdjustTokenQuota(context.Background(), task, tc.delta)
					require.NoError(t, db.Callback().Query().Remove("task-token:count"))
					expectedQueries := 1
					if tc.period != "" {
						expectedQueries++
					} // The authoritative period row lock remains.
					assert.Equal(t, expectedQueries, queries)
					var got model.Token
					require.NoError(t, db.Unscoped().First(&got, token.Id).Error)
					assert.Equal(t, tc.remain, got.RemainQuota)
					assert.Equal(t, tc.used, got.UsedQuota)
					if tc.period != "" {
						assert.Equal(t, tc.periodUsed, got.QuotaPeriodUsed)
					}
					assert.Equal(t, token.Key, got.Key)
					assert.Equal(t, token.Name, got.Name)
				})
			}

			for i, tc := range []struct {
				name, period      string
				emptyKey, deleted bool
			}{
				{name: "midjourney_regular"},
				{name: "midjourney_period", period: model.QuotaPeriodDay},
				{name: "midjourney_empty", emptyKey: true},
				{name: "midjourney_deleted", deleted: true},
			} {
				t.Run(tc.name, func(t *testing.T) {
					id := 100 + i
					user := model.User{Id: id, Username: tc.name, AffCode: tc.name, Quota: 80, UsedQuota: 20, RequestCount: 1}
					channel := model.Channel{Id: id, Key: tc.name, UsedQuota: 20}
					token := model.Token{Id: id, Key: tc.name, Name: tc.name, RemainQuota: 80, UsedQuota: 20, QuotaPeriod: tc.period, QuotaPeriodLimit: 100, QuotaPeriodUsed: 20, QuotaPeriodStart: model.QuotaPeriodStart(model.QuotaPeriodDay, time.Now())}
					if tc.emptyKey {
						token.Key = ""
					}
					require.NoError(t, db.Create(&user).Error)
					require.NoError(t, db.Create(&channel).Error)
					require.NoError(t, db.Create(&token).Error)
					if tc.deleted {
						require.NoError(t, db.Delete(&token).Error)
					}
					task := &model.Midjourney{MjId: tc.name, UserId: id, TokenId: id, ChannelId: id, Quota: 20, Action: "IMAGINE"}
					require.NoError(t, db.Create(task).Error)
					assert.True(t, RefundMidjourneyQuota(context.Background(), task, "upstream failure"))
					require.NoError(t, db.First(&user, id).Error)
					require.NoError(t, db.First(&channel, id).Error)
					require.NoError(t, db.Unscoped().First(&token, id).Error)
					require.NoError(t, db.First(task, task.Id).Error)
					assert.Equal(t, 100, user.Quota)
					assert.Zero(t, user.UsedQuota)
					assert.Equal(t, 1, user.RequestCount)
					assert.Zero(t, channel.UsedQuota)
					assert.Zero(t, task.Quota)
					if tc.emptyKey || tc.deleted || tc.period != "" {
						assert.Equal(t, 80, token.RemainQuota)
						assert.Equal(t, 20, token.UsedQuota)
					} else {
						assert.Equal(t, 100, token.RemainQuota)
						assert.Zero(t, token.UsedQuota)
					}
					if tc.period != "" {
						assert.Zero(t, token.QuotaPeriodUsed)
					}
					var log model.Log
					require.NoError(t, db.Where("user_id = ?", id).First(&log).Error)
					assert.Equal(t, model.LogTypeRefund, log.Type)
					assert.Equal(t, 20, log.Quota)
					assert.Equal(t, id, log.TokenId)
					assert.True(t, RefundMidjourneyQuota(context.Background(), task, "duplicate poll"))
					var logs int64
					require.NoError(t, db.Model(&model.Log{}).Where("user_id = ?", id).Count(&logs).Error)
					assert.Equal(t, int64(1), logs)
				})
			}
		})
	}
}
