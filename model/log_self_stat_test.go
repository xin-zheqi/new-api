package model

import (
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestSumUserUsedQuotaDatabaseMatrix(t *testing.T) {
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
			connection, err := db.DB()
			require.NoError(t, err)
			connection.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, connection.Close()) })
			require.False(t, db.Migrator().HasTable(&Log{}), "requires a dedicated empty test database")
			require.NoError(t, db.AutoMigrate(&Log{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Log{})) })

			previousLogDB, previousLogType := LOG_DB, common.LogDatabaseType()
			LOG_DB = db
			common.SetLogDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				LOG_DB = previousLogDB
				common.SetLogDatabaseType(previousLogType)
				initCol()
			})
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("log database: %s %s", dialect, version)

			now := time.Now().Unix()
			logs := []Log{
				{UserId: 10, Username: "former-name", Type: LogTypeConsume, CreatedAt: now - 300, Quota: 100, PromptTokens: 10, CompletionTokens: 20},
				{UserId: 10, Username: "lab%user", Type: LogTypeConsume, CreatedAt: now - 10, Quota: 200, PromptTokens: 30, CompletionTokens: 40, TokenName: "access", ModelName: "model", ChannelId: 2, Group: "research"},
				{UserId: 20, Username: "lab-other-user", Type: LogTypeConsume, CreatedAt: now - 10, Quota: 900, PromptTokens: 500, CompletionTokens: 500, TokenName: "access", ModelName: "model", ChannelId: 2, Group: "research"},
				{UserId: 10, Username: "lab%user", Type: LogTypeError, CreatedAt: now - 10, Quota: 900, PromptTokens: 500, CompletionTokens: 500},
			}
			require.NoError(t, db.Create(&logs).Error)

			for _, tc := range []struct {
				name, model, token, group string
				userID, channel           int
				start, end                int64
				want                      Stat
			}{
				{name: "stable ID includes former usernames without matching other users", userID: 10, want: Stat{Quota: 300, Rpm: 1, Tpm: 70}},
				{name: "quota time window leaves recent rate semantics unchanged", userID: 10, start: now - 400, end: now - 200, want: Stat{Quota: 100, Rpm: 1, Tpm: 70}},
				{name: "all existing filters apply to both statistics", userID: 10, model: "model", token: "access", group: "research", channel: 2, want: Stat{Quota: 200, Rpm: 1, Tpm: 70}},
				{name: "unmatched filter returns zeros", userID: 10, token: "missing"},
				{name: "another authenticated user remains isolated", userID: 20, want: Stat{Quota: 900, Rpm: 1, Tpm: 1000}},
			} {
				t.Run(tc.name, func(t *testing.T) {
					stat, err := SumUserUsedQuota(tc.userID, tc.start, tc.end, tc.model, tc.token, tc.channel, tc.group)
					require.NoError(t, err)
					assert.Equal(t, tc.want, stat)
				})
			}
			for _, userID := range []int{0, -1} {
				stat, err := SumUserUsedQuota(userID, 0, 0, "", "", 0, "")
				require.Error(t, err)
				assert.Equal(t, Stat{}, stat)
			}
		})
	}
}
