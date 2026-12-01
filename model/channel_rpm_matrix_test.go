package model

import (
	"os"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

// RPM lives in the existing settings JSON. Old channels remain unlimited and
// enabling/removing the rule must preserve their credentials and other options.
func TestChannelRPMSettingsDatabaseMatrix(t *testing.T) {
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
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "rpm_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&Channel{}))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Channel{}))
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)
			legacy := Channel{Name: "existing-channel", Type: 1, Key: "preserved-key", Status: 1, OtherSettings: `{"allow_service_tier":true}`}
			require.NoError(t, db.Create(&legacy).Error)
			for range 2 {
				require.NoError(t, db.AutoMigrate(&Channel{}))
			}
			var loaded Channel
			require.NoError(t, db.First(&loaded, legacy.Id).Error)
			assert.Zero(t, loaded.GetOtherSettings().RPMLimit)
			for _, limit := range []int{120, 0} {
				settings := loaded.GetOtherSettings()
				settings.RPMLimit = limit
				loaded.SetOtherSettings(settings)
				require.NoError(t, loaded.ValidateSettings())
				require.NoError(t, db.Model(&loaded).Select("settings").Updates(&loaded).Error)
				// This is also the projection used by the enable/reset endpoint.
				var projection []Channel
				require.NoError(t, db.Select("id", "settings").Where("id IN ?", []int{legacy.Id}).Find(&projection).Error)
				require.Len(t, projection, 1)
				assert.Equal(t, limit, projection[0].GetOtherSettings().RPMLimit)
				require.NoError(t, db.First(&loaded, legacy.Id).Error)
				assert.Equal(t, "preserved-key", loaded.Key)
				assert.Equal(t, 1, loaded.Status)
				assert.True(t, loaded.GetOtherSettings().AllowServiceTier)
			}
			assert.NotContains(t, loaded.OtherSettings, "rpm_limit")
		})
	}
}
