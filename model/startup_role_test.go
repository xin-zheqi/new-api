package model

import (
	"maps"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestStartupMaintenanceNodeRoleDatabaseMatrix(t *testing.T) {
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
			for _, fixture := range []interface{}{&Setup{}, &User{}, &Option{}} {
				require.False(t, db.Migrator().HasTable(fixture), "use a dedicated empty test database")
			}
			require.NoError(t, db.AutoMigrate(&Setup{}, &User{}, &Option{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Setup{}, &User{}, &Option{})) })
			useOptionTestDB(t, db, common.DatabaseType(dialect))
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)
			t.Run("setup", testSetupMaintenanceNodeRole)
			t.Run("audit option", testContentAuditOptionMaintenanceNodeRole)
		})
	}
}

func testSetupMaintenanceNodeRole(t *testing.T) {
	t.Helper()
	previousMaster, previousSetup := common.IsMasterNode, constant.Setup
	t.Cleanup(func() { common.IsMasterNode, constant.Setup = previousMaster, previousSetup })
	for _, master := range []bool{false, true} {
		common.IsMasterNode = master
		require.NoError(t, DB.Where("1 = 1").Delete(&Setup{}).Error)
		require.NoError(t, DB.Unscoped().Where("1 = 1").Delete(&User{}).Error)
		CheckSetup()
		assert.False(t, constant.Setup, "a fresh installation remains uninitialized (master=%v)", master)
		require.NoError(t, DB.Create(&User{Username: "existing-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled}).Error)
		CheckSetup()
		CheckSetup()
		assert.True(t, constant.Setup, "every node recognizes the existing root (master=%v)", master)
		var count int64
		require.NoError(t, DB.Model(&Setup{}).Count(&count).Error)
		if master {
			assert.EqualValues(t, 1, count, "master backfills once")
		} else {
			assert.Zero(t, count, "slave only reads legacy setup state")
		}
	}
	common.IsMasterNode = false
	before := GetSetup()
	require.NotNil(t, before)
	CheckSetup()
	assert.True(t, constant.Setup)
	assert.Equal(t, before, GetSetup(), "slave preserves existing setup metadata")
}

func testContentAuditOptionMaintenanceNodeRole(t *testing.T) {
	t.Helper()
	previousMaster := common.IsMasterNode
	previousSettings := common.GetContentAuditSettings()
	previousPolicy := CurrentRequestPolicy()
	previousWechatPrice, previousWechatMin := setting.WechatUnitPrice, setting.WechatMinTopUp
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = maps.Clone(previousPolicy.Options)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.IsMasterNode = previousMaster
		settings, err := common.Marshal(previousSettings)
		require.NoError(t, err)
		require.NoError(t, common.ApplyContentAuditSettings(string(settings)))
		requestPolicySnapshot.Store(previousPolicy)
		setting.WechatUnitPrice, setting.WechatMinTopUp = previousWechatPrice, previousWechatMin
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})
	const legacy = `{"enabled":false,"retention_days":14,"secret":"legacy-secret"}`
	normalized, err := common.NormalizeContentAuditSettings(legacy)
	require.NoError(t, err)
	for _, master := range []bool{false, true} {
		common.IsMasterNode = master
		require.NoError(t, DB.Where("1 = 1").Delete(&Option{}).Error)
		require.NoError(t, DB.Create(&Option{Key: common.ContentAuditOption, Value: legacy}).Error)
		loadOptionsFromDatabase()
		loadOptionsFromDatabase()
		var stored Option
		require.NoError(t, DB.Where(map[string]interface{}{"key": common.ContentAuditOption}).First(&stored).Error)
		if master {
			assert.Equal(t, normalized, stored.Value)
		} else {
			assert.Equal(t, legacy, stored.Value, "slave must not rewrite the shared option")
		}
		common.OptionMapRWMutex.RLock()
		assert.Equal(t, normalized, common.OptionMap[common.ContentAuditOption], "all nodes discard secrets from memory")
		common.OptionMapRWMutex.RUnlock()
		assert.Equal(t, 14, common.GetContentAuditSettings().RetentionDays)
	}

	t.Run("concurrent admin update survives normalization", func(t *testing.T) {
		common.IsMasterNode = true
		require.NoError(t, DB.Model(&Option{}).Where(map[string]interface{}{"key": common.ContentAuditOption}).Update("value", legacy).Error)
		const edited = `{"enabled":false,"retention_days":30}`
		updated := false
		// Commit an administrator edit after the loader obtained its snapshot,
		// before it attempts to remove the old secret. No timing sleeps needed.
		require.NoError(t, DB.Callback().Query().After("gorm:query").Register("startup_role_admin_edit", func(tx *gorm.DB) {
			if updated || tx.Statement.Table != "options" {
				return
			}
			updated = true
			tx.AddError(DB.Model(&Option{}).Where(map[string]interface{}{"key": common.ContentAuditOption}).Update("value", edited).Error)
		}))
		t.Cleanup(func() { assert.NoError(t, DB.Callback().Query().Remove("startup_role_admin_edit")) })
		loadOptionsFromDatabase()
		assert.True(t, updated)
		var stored Option
		require.NoError(t, DB.Where(map[string]interface{}{"key": common.ContentAuditOption}).First(&stored).Error)
		assert.Equal(t, edited, stored.Value, "cleanup must not overwrite a concurrent admin save")
		loadOptionsFromDatabase()
		assert.Equal(t, 30, common.GetContentAuditSettings().RetentionDays, "the next sync picks up the admin edit")
	})
}
