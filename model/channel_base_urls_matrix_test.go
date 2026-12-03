package model

import (
	"context"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

// Both additions use existing JSON/text columns. Exercise an old single-URL
// channel/task and a fresh multi-URL channel/task without a destructive rewrite.
func TestChannelBaseURLsDatabaseMatrix(t *testing.T) {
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
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "url_config_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&Task{}, &Channel{}))
				assert.NoError(t, sqlDB.Close())
			})
			originalDB := DB
			DB = db
			previousDialect := common.MainDatabaseType()
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			t.Cleanup(func() { common.SetMainDatabaseType(previousDialect) })
			t.Cleanup(func() { DB = originalDB })
			require.NoError(t, db.AutoMigrate(&Channel{}, &Task{}))
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)

			legacy := Channel{Name: "existing-channel", Type: constant.ChannelTypeOpenAI, Key: "preserved-key", Status: common.ChannelStatusEnabled,
				BaseURL: common.GetPointer("https://primary.example/prefix/"), Setting: common.GetPointer(`{"proxy":"http://127.0.0.1:8080","http_protocol":"http1","reject_empty_response":true}`), OtherSettings: `{"rpm_limit":120}`}
			require.NoError(t, db.Create(&legacy).Error)
			oldTask := Task{TaskID: "legacy-task", UserId: 41, ChannelId: legacy.Id, Status: TaskStatusSubmitted,
				PrivateData: TaskPrivateData{Key: "legacy-key", UpstreamTaskID: "upstream-old", Execution: &TaskExecutionSnapshot{RequestID: "legacy-request", RequestPath: "/v1/videos"}, BillingSource: "wallet", TokenId: 42}}
			require.NoError(t, db.Create(&oldTask).Error)

			for range 2 {
				require.NoError(t, db.AutoMigrate(&Channel{}, &Task{}))
			}
			var loaded Channel
			require.NoError(t, db.First(&loaded, legacy.Id).Error)
			assert.Equal(t, []string{*legacy.BaseURL}, loaded.GetBaseURLs())
			for _, alternatives := range [][]string{{"https://secondary.example/prefix"}, nil} {
				settings := loaded.GetSetting()
				settings.BaseURLs, settings.BaseURLStrategy = alternatives, dto.BaseURLStrategyLatency
				loaded.SetSetting(settings)
				require.NoError(t, loaded.ValidateSettings())
				require.NoError(t, db.Model(&loaded).Select("setting").Updates(&loaded).Error)
				require.NoError(t, db.First(&loaded, legacy.Id).Error)
				assert.Equal(t, legacy.Key, loaded.Key)
				assert.Equal(t, legacy.Status, loaded.Status)
				assert.Equal(t, *legacy.BaseURL, *loaded.BaseURL)
				assert.Equal(t, "http://127.0.0.1:8080", loaded.GetSetting().Proxy)
				assert.True(t, loaded.GetSetting().RejectEmptyResponse)
				assert.Equal(t, 120, loaded.GetOtherSettings().RPMLimit)
				projection, err := GetChannelURLConfig(context.Background(), legacy.Id)
				require.NoError(t, err)
				assert.Empty(t, projection.Key, "status queries must not load credentials")
				assert.Equal(t, loaded.GetBaseURLs(), projection.GetBaseURLs())
			}

			fresh := Channel{Name: "fresh-channel", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Key: "fresh-key", BaseURL: common.GetPointer("https://first.example")}
			fresh.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://second.example"}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
			require.NoError(t, fresh.ValidateSettings())
			require.NoError(t, db.Create(&fresh).Error)
			var freshLoaded Channel
			require.NoError(t, db.First(&freshLoaded, fresh.Id).Error)
			assert.Equal(t, fresh.GetBaseURLs(), freshLoaded.GetBaseURLs())
			// A strategy edit must round-trip even fields from a newer gateway version.
			raw := `{"base_urls":["https://second.example"],"future_option":9007199254740993,"proxy":"http://localhost:8181","base_url_strategy":"round_robin"}`
			require.NoError(t, db.Model(&fresh).UpdateColumn("setting", raw).Error)
			require.NoError(t, UpdateChannelURLStrategy(context.Background(), fresh.Id, "latency"))
			require.NoError(t, db.First(&freshLoaded, fresh.Id).Error)
			assert.Contains(t, *freshLoaded.Setting, `"future_option":9007199254740993`)
			assert.Equal(t, "latency", freshLoaded.GetSetting().BaseURLStrategy)
			assert.Equal(t, "http://localhost:8181", freshLoaded.GetSetting().Proxy)
			require.NoError(t, db.Model(&fresh).UpdateColumn("other_info", `{"source":"ionet"}`).Error)
			require.Error(t, UpdateChannelURLStrategy(context.Background(), fresh.Id, "random"))
			assert.Equal(t, fresh.Key, freshLoaded.Key)
			assert.Equal(t, fresh.GetBaseURLs(), freshLoaded.GetBaseURLs())
			require.Error(t, UpdateChannelURLStrategy(context.Background(), fresh.Id, "fastest"))
			require.Error(t, UpdateChannelURLStrategy(context.Background(), legacy.Id, "random"))
			require.NoError(t, db.First(&freshLoaded, fresh.Id).Error)
			assert.Equal(t, "latency", freshLoaded.GetSetting().BaseURLStrategy)
			disabled := Channel{Name: "disabled-channel", Type: fresh.Type, Status: common.ChannelStatusManuallyDisabled, Key: "hidden-disabled-key", BaseURL: fresh.BaseURL, Setting: fresh.Setting}
			require.NoError(t, db.Create(&disabled).Error)
			second := Channel{Name: "another-enabled-channel", Type: fresh.Type, Status: common.ChannelStatusEnabled, Key: "hidden-enabled-key", BaseURL: fresh.BaseURL, Setting: fresh.Setting}
			require.NoError(t, db.Create(&second).Error)
			page, err := LoadMultiURLChannels(0, 1)
			require.NoError(t, err)
			require.Len(t, page, 1)
			assert.Equal(t, fresh.Id, page[0].Id, "old single-URL and disabled channels are not monitored")
			assert.Empty(t, page[0].Key)
			page, err = LoadMultiURLChannels(page[0].Id, 1)
			require.NoError(t, err)
			require.Len(t, page, 1)
			assert.Equal(t, second.Id, page[0].Id)
			assert.Empty(t, page[0].Key)
			page, err = LoadMultiURLChannels(second.Id, 1)
			require.NoError(t, err)
			assert.Empty(t, page)

			var oldLoaded Task
			require.NoError(t, db.First(&oldLoaded, oldTask.ID).Error)
			require.NotNil(t, oldLoaded.PrivateData.Execution)
			assert.Empty(t, oldLoaded.PrivateData.Execution.BaseURL)
			assert.Equal(t, *legacy.BaseURL, oldLoaded.ResolveBaseURL(&legacy))
			oldLoaded.PrivateData.Execution.BaseURL = "https://secondary.example/prefix"
			require.NoError(t, db.Model(&oldLoaded).Select("private_data").Updates(&oldLoaded).Error)
			for range 2 {
				require.NoError(t, db.AutoMigrate(&Channel{}, &Task{}))
			}
			require.NoError(t, db.First(&oldLoaded, oldTask.ID).Error)
			assert.Equal(t, "https://secondary.example/prefix", oldLoaded.ResolveBaseURL(&legacy))
			assert.Equal(t, "legacy-key", oldLoaded.PrivateData.Key)
			assert.Equal(t, "upstream-old", oldLoaded.PrivateData.UpstreamTaskID)
			assert.Equal(t, "legacy-request", oldLoaded.PrivateData.Execution.RequestID)
			assert.Equal(t, 42, oldLoaded.PrivateData.TokenId)
			assert.Equal(t, "wallet", oldLoaded.PrivateData.BillingSource)
			freshTask := Task{TaskID: "fresh-task", ChannelId: fresh.Id, PrivateData: TaskPrivateData{Execution: &TaskExecutionSnapshot{BaseURL: "https://second.example"}, KeyFingerprint: "safe-key-fingerprint"}}
			require.NoError(t, db.Create(&freshTask).Error)
			var freshTaskLoaded Task
			require.NoError(t, db.First(&freshTaskLoaded, freshTask.ID).Error)
			assert.Equal(t, "https://second.example", freshTaskLoaded.ResolveBaseURL(&fresh))
			assert.Equal(t, "safe-key-fingerprint", freshTaskLoaded.PrivateData.KeyFingerprint)
			publicJSON, err := common.Marshal(freshTaskLoaded)
			require.NoError(t, err)
			assert.NotContains(t, string(publicJSON), "second.example", "endpoint provenance remains private")
		})
	}
}
