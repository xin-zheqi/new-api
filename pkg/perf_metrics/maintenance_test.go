package perfmetrics

import (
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

func TestPerformanceMaintenanceRolesDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			require.False(t, db.Migrator().HasTable(&model.PerfMetric{}), "use a dedicated empty test database")
			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&model.PerfMetric{})) })
			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			previousMaster, previousDB := common.IsMasterNode, model.DB
			common.IsMasterNode, model.DB = false, db
			hotBuckets.Clear()
			t.Cleanup(func() {
				hotBuckets.Clear()
				common.IsMasterNode, model.DB = previousMaster, previousDB
			})

			now := time.Now()
			oldMetric := model.PerfMetric{ModelName: "expired", Group: "default", BucketTs: now.Add(-72 * time.Hour).Unix(), RequestCount: 1}
			require.NoError(t, db.Create(&oldMetric).Error)
			cleanupExpiredMetrics(1)
			var remaining int64
			require.NoError(t, db.Model(&model.PerfMetric{}).Where("id = ?", oldMetric.Id).Count(&remaining).Error)
			assert.EqualValues(t, 1, remaining, "slaves must not purge shared history")

			// Samples belong to this process, so a slave still has to flush its
			// completed bucket. A blanket master-only guard would lose this data.
			key := bucketKey{model: "slave-model", group: "default", bucketTs: bucketStart(now.Add(-time.Hour).Unix())}
			bucket := &atomicBucket{}
			bucket.add(Sample{Success: true, LatencyMs: 100, OutputTokens: 20, GenerationMs: 80})
			hotBuckets.Store(key, bucket)
			flushCompletedBuckets()
			var stored model.PerfMetric
			require.NoError(t, db.Where("model_name = ?", key.model).First(&stored).Error)
			assert.EqualValues(t, 1, stored.RequestCount)
			assert.EqualValues(t, 1, stored.SuccessCount)
			assert.EqualValues(t, 20, stored.OutputTokens)
			assert.EqualValues(t, 0, bucket.snapshot().requestCount)

			common.IsMasterNode = true
			cleanupExpiredMetrics(1)
			require.NoError(t, db.Model(&model.PerfMetric{}).Where("id = ?", oldMetric.Id).Count(&remaining).Error)
			assert.Zero(t, remaining, "master purges expired history")
			require.NoError(t, db.Model(&model.PerfMetric{}).Where("id = ?", stored.Id).Count(&remaining).Error)
			assert.EqualValues(t, 1, remaining, "recent samples are preserved")
		})
	}
}
