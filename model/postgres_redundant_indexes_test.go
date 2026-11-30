package model

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type postgresIndexLegacyUser struct {
	Id                       int                        `json:"id"`
	Username                 string                     `json:"username" gorm:"unique;index" validate:"max=20"`
	Password                 string                     `json:"password" gorm:"not null;" validate:"min=8,max=20"`
	OriginalPassword         string                     `json:"original_password" gorm:"-:all"` // this field is only for Password change verification, don't save it to database!
	DisplayName              string                     `json:"display_name" gorm:"index" validate:"max=20"`
	Identity                 string                     `json:"identity" gorm:"type:varchar(16);default:'';index"`
	IdentityRequested        string                     `json:"identity_requested,omitempty" gorm:"type:varchar(16);default:'';index"`
	IdentityReviewStatus     string                     `json:"identity_review_status,omitempty" gorm:"type:varchar(16);default:'';index"`
	Role                     int                        `json:"role" gorm:"type:int;default:1"`   // admin, common
	Status                   int                        `json:"status" gorm:"type:int;default:1"` // enabled, disabled
	Email                    string                     `json:"email" gorm:"index" validate:"max=50"`
	GitHubId                 string                     `json:"github_id" gorm:"column:github_id;index"`
	DiscordId                string                     `json:"discord_id" gorm:"column:discord_id;index"`
	OidcId                   string                     `json:"oidc_id" gorm:"column:oidc_id;index"`
	WeChatId                 string                     `json:"wechat_id" gorm:"column:wechat_id;index"`
	TelegramId               string                     `json:"telegram_id" gorm:"column:telegram_id;index"`
	VerificationCode         string                     `json:"verification_code" gorm:"-:all"`                         // this field is only for Email verification, don't save it to database!
	AccessToken              *string                    `json:"-" gorm:"type:char(32);column:access_token;uniqueIndex"` // this token is for system management
	Quota                    int                        `json:"quota" gorm:"default:0"`
	UsedQuota                int                        `json:"used_quota" gorm:"default:0;column:used_quota"` // used quota
	RequestCount             int                        `json:"request_count" gorm:"type:int;default:0;"`      // request number
	Group                    string                     `json:"group" gorm:"type:varchar(64);default:'default'"`
	RateLimitEnabled         bool                       `json:"rate_limit_enabled" gorm:"column:rate_limit_enabled"`
	RateLimitDurationMinutes int                        `json:"rate_limit_duration_minutes" gorm:"column:rate_limit_duration_minutes"`
	RateLimitTotalCount      int                        `json:"rate_limit_total_count" gorm:"column:rate_limit_total_count"`
	RateLimitSuccessCount    int                        `json:"rate_limit_success_count" gorm:"column:rate_limit_success_count"`
	AffCode                  string                     `json:"aff_code" gorm:"type:varchar(32);column:aff_code;uniqueIndex"`
	AffCount                 int                        `json:"aff_count" gorm:"type:int;default:0;column:aff_count"`
	AffQuota                 int                        `json:"aff_quota" gorm:"default:0;column:aff_quota"`           // 邀请剩余额度
	AffHistoryQuota          int                        `json:"aff_history_quota" gorm:"default:0;column:aff_history"` // 邀请历史额度
	InviterId                int                        `json:"inviter_id" gorm:"type:int;column:inviter_id;index"`
	DeletedAt                gorm.DeletedAt             `gorm:"index"`
	LinuxDOId                string                     `json:"linux_do_id" gorm:"column:linux_do_id;index"`
	Setting                  string                     `json:"setting" gorm:"type:text;column:setting"`
	Remark                   string                     `json:"remark,omitempty" gorm:"type:varchar(255)" validate:"max=255"`
	StripeCustomer           string                     `json:"stripe_customer" gorm:"type:varchar(64);column:stripe_customer;index"`
	CreatedAt                int64                      `json:"created_at" gorm:"autoCreateTime;column:created_at"`
	LastLoginAt              int64                      `json:"last_login_at" gorm:"default:0;column:last_login_at"`
	AuthVersion              int64                      `json:"-" gorm:"type:bigint;not null;default:1;column:auth_version"`
	AdminPermissions         map[string]map[string]bool `json:"admin_permissions,omitempty" gorm:"-:all"`
}

func (postgresIndexLegacyUser) TableName() string { return "users" }

type postgresIndexLegacyTopUp struct {
	Id                   int     `json:"id"`
	UserId               int     `json:"user_id" gorm:"index"`
	Amount               int64   `json:"amount"`
	Money                float64 `json:"money"`
	CreditedQuota        int64   `json:"credited_quota" gorm:"type:bigint;not null;default:0"`
	TradeNo              string  `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod        string  `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider      string  `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Source               string  `json:"source" gorm:"type:varchar(32);not null;default:'';index"`
	Currency             string  `json:"currency" gorm:"type:varchar(8);not null;default:''"`
	ExpectedAmountMicros int64   `json:"expected_amount_micros" gorm:"type:bigint;not null;default:0"`
	ExpectedCurrency     string  `json:"expected_currency" gorm:"type:varchar(8);not null;default:''"`
	InvoiceAmountMicros  int64   `json:"invoice_amount_micros" gorm:"type:bigint;not null;default:0"`
	InvoiceCurrency      string  `json:"invoice_currency" gorm:"type:varchar(8);not null;default:''"`
	CreateTime           int64   `json:"create_time" gorm:"index"`
	PaymentExpireTime    int64   `json:"payment_expire_time" gorm:"type:bigint;not null;default:0;index"`
	CompleteTime         int64   `json:"complete_time"`
	Status               string  `json:"status"`
}

func (postgresIndexLegacyTopUp) TableName() string { return "top_ups" }

type postgresIndexLegacyTwoFA struct {
	Id             int            `json:"id" gorm:"primaryKey"`
	UserId         int            `json:"user_id" gorm:"unique;not null;index"`
	Secret         string         `json:"-" gorm:"type:varchar(255);not null"` // TOTP密钥，不返回给前端
	IsEnabled      bool           `json:"is_enabled"`
	FailedAttempts int            `json:"failed_attempts" gorm:"default:0"`
	LockedUntil    *time.Time     `json:"locked_until,omitempty"`
	LastUsedAt     *time.Time     `json:"last_used_at,omitempty"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
	DeletedAt      gorm.DeletedAt `json:"-" gorm:"index"`
}

func (postgresIndexLegacyTwoFA) TableName() string { return "two_fas" }

type postgresIndexLegacySubscriptionOrder struct {
	Id     int     `json:"id"`
	UserId int     `json:"user_id" gorm:"index"`
	PlanId int     `json:"plan_id" gorm:"index"`
	Money  float64 `json:"money"`

	// Exact monetary snapshots use millionths of the major currency unit. Money
	// remains for compatibility with existing order and top-up views.
	ExpectedAmountMicros int64  `json:"expected_amount_micros" gorm:"type:bigint;not null;default:0"`
	ExpectedCurrency     string `json:"expected_currency" gorm:"type:varchar(8);not null;default:''"`
	PaidAmountMicros     int64  `json:"paid_amount_micros" gorm:"type:bigint;not null;default:0"`
	PaidCurrency         string `json:"paid_currency" gorm:"type:varchar(8);not null;default:''"`
	PlanSnapshot         string `json:"-" gorm:"type:text"`

	TradeNo           string `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod     string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider   string `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Status            string `json:"status"`
	CreateTime        int64  `json:"create_time"`
	PaymentExpireTime int64  `json:"payment_expire_time" gorm:"type:bigint;not null;default:0;index"`
	CompleteTime      int64  `json:"complete_time"`

	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
}

func (postgresIndexLegacySubscriptionOrder) TableName() string { return "subscription_orders" }

func TestPostgresRedundantIndexMigrationMatrix(t *testing.T) {
	models := []interface{}{&User{}, &TopUp{}, &TwoFA{}, &SubscriptionOrder{}}
	legacy := []interface{}{&postgresIndexLegacyUser{}, &postgresIndexLegacyTopUp{}, &postgresIndexLegacyTwoFA{}, &postgresIndexLegacySubscriptionOrder{}}
	ordinary := []string{"idx_users_username", "idx_top_ups_trade_no", "idx_two_fas_user_id", "idx_subscription_orders_trade_no"}
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		for _, upgrade := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/upgrade=%t", engine, upgrade), func(t *testing.T) {
				db, _ := openQueryAuditTestDatabase(t, engine, false)
				for _, model := range models {
					require.False(t, db.Migrator().HasTable(model), "use an empty dedicated database")
				}
				t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(models...)) })
				// Compare against the actual released migration, rather than
				// accepting new repeated DDL as a consequence of index cleanup.
				require.NoError(t, db.AutoMigrate(legacy...))
				recorder := &migrationSQLRecorder{}
				require.NoError(t, db.Session(&gorm.Session{Logger: recorder}).AutoMigrate(legacy...))
				baselineMutations := recorder.schemaMutations()
				require.NoError(t, db.Migrator().DropTable(legacy...))
				if upgrade {
					require.NoError(t, db.AutoMigrate(legacy...))
					for i, model := range models {
						require.True(t, db.Migrator().HasIndex(model, ordinary[i]))
					}
				} else {
					require.NoError(t, db.AutoMigrate(models...))
				}
				accessToken := "0123456789abcdef0123456789abcdef"
				user := User{Username: "preserved-user", Password: "preserved-password", AccessToken: &accessToken, AffCode: "preserved-aff", Quota: 321, AuthVersion: 7, Setting: `{"language":"zh"}`}
				topup := TopUp{UserId: 41, TradeNo: "preserved-topup", Money: 20, CreditedQuota: 123, Status: "success"}
				twoFA := TwoFA{UserId: 41, Secret: "preserved-2fa-secret", FailedAttempts: 3, IsEnabled: true}
				order := SubscriptionOrder{UserId: 41, PlanId: 17, TradeNo: "preserved-subscription", PlanSnapshot: `{"title":"frozen"}`, Status: "success"}
				for _, row := range []interface{}{&user, &topup, &twoFA, &order} {
					require.NoError(t, db.Create(row).Error)
				}
				// Capture database-normalized defaults before upgrading, including
				// secret, billing and authorization fields that cleanup must not touch.
				require.NoError(t, db.First(&user, user.Id).Error)
				require.NoError(t, db.First(&topup, topup.Id).Error)
				require.NoError(t, db.First(&twoFA, twoFA.Id).Error)
				require.NoError(t, db.First(&order, order.Id).Error)
				beforeIndexes := make([]map[string]queryAuditDatabaseIndex, len(models))
				for i, table := range []string{"users", "top_ups", "two_fas", "subscription_orders"} {
					beforeIndexes[i] = queryAuditDatabaseIndexes(t, db, table)
				}
				for pass := 0; pass < 2; pass++ {
					recorder.reset()
					require.NoError(t, db.Session(&gorm.Session{Logger: recorder}).AutoMigrate(models...))
					require.NoError(t, removePostgresRedundantIndexes(db))
					// SQLite and PostgreSQL have pre-existing type/table
					// normalization DDL. Cleanup must add none of its own.
					assert.Equal(t, baselineMutations, recorder.schemaMutations(), "startup must not add schema changes beyond the released migration")
					for _, statement := range recorder.statements {
						assert.NotContains(t, strings.ToLower(statement), "idx_users_username", "redundant candidate must not be recreated")
						assert.NotContains(t, strings.ToLower(statement), "idx_top_ups_trade_no", "redundant candidate must not be recreated")
						assert.NotContains(t, strings.ToLower(statement), "idx_two_fas_user_id", "redundant candidate must not be recreated")
						assert.NotContains(t, strings.ToLower(statement), "idx_subscription_orders_trade_no", "redundant candidate must not be recreated")
					}
				}
				var gotUser User
				var gotTopUp TopUp
				var gotTwoFA TwoFA
				var gotOrder SubscriptionOrder
				require.NoError(t, db.First(&gotUser, user.Id).Error)
				require.NoError(t, db.First(&gotTopUp, topup.Id).Error)
				require.NoError(t, db.First(&gotTwoFA, twoFA.Id).Error)
				require.NoError(t, db.First(&gotOrder, order.Id).Error)
				assert.Equal(t, user, gotUser)
				assert.Equal(t, topup, gotTopUp)
				assert.Equal(t, twoFA, gotTwoFA)
				assert.Equal(t, order, gotOrder)
				for i, table := range []string{"users", "top_ups", "two_fas", "subscription_orders"} {
					after := queryAuditDatabaseIndexes(t, db, table)
					for name, definition := range beforeIndexes[i] {
						if (engine == "postgres" || engine == "sqlite") && name == ordinary[i] {
							continue
						}
						assert.Equal(t, definition, after[name], "preserve existing index %s", name)
					}
					// SQLite rebuilds the legacy users table during its existing
					// type normalization. Its redundant username index is omitted
					// on rebuild; the unique constraint must still cover lookup.
					assert.Equal(t, upgrade && (engine == "mysql" || (engine == "sqlite" && i != 0)), db.Migrator().HasIndex(models[i], ordinary[i]), ordinary[i])
				}
				for _, duplicate := range []interface{}{
					&User{Username: user.Username, Password: "other", AffCode: "different-aff"},
					&TopUp{TradeNo: topup.TradeNo},
					&TwoFA{UserId: twoFA.UserId, Secret: "other-secret"},
					&SubscriptionOrder{TradeNo: order.TradeNo},
				} {
					assert.Error(t, db.Create(duplicate).Error, "unique protection must still reject duplicates")
				}
			})
		}
	}
}

func TestPostgresRedundantIndexPreservesCustomDefinitions(t *testing.T) {
	for _, definition := range []string{
		`CREATE INDEX idx_users_username ON users (username text_pattern_ops)`,
		`CREATE INDEX idx_users_username ON users (username COLLATE "C")`,
		`CREATE INDEX idx_users_username ON users (username) WHERE username <> ''`,
		`CREATE INDEX idx_users_username ON users (username DESC)`,
		`CREATE INDEX idx_users_username ON users USING hash (username)`,
		`CREATE INDEX idx_users_username ON users ((lower(username)))`,
		`CREATE INDEX idx_users_username ON users (username, id)`,
	} {
		t.Run(definition, func(t *testing.T) {
			db, _ := openQueryAuditTestDatabase(t, "postgres", false)
			require.False(t, db.Migrator().HasTable(&User{}))
			require.NoError(t, db.AutoMigrate(&User{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&User{})) })
			require.NoError(t, db.Exec(definition).Error)
			require.NoError(t, removePostgresRedundantIndexes(db))
			assert.True(t, db.Migrator().HasIndex(&User{}, "idx_users_username"), "custom lookup coverage must remain")
		})
	}
}

func TestPostgresRedundantIndexCleanupRestoresSessionTimeouts(t *testing.T) {
	db, _ := openQueryAuditTestDatabase(t, "postgres", false)
	var beforeLock, beforeStatement string
	require.NoError(t, db.Raw("SHOW lock_timeout").Scan(&beforeLock).Error)
	require.NoError(t, db.Raw("SHOW statement_timeout").Scan(&beforeStatement).Error)
	require.NoError(t, db.Exec("SET lock_timeout = '7s'").Error)
	require.NoError(t, db.Exec("SET statement_timeout = '19s'").Error)
	defer db.Exec("SELECT set_config('lock_timeout', ?, false), set_config('statement_timeout', ?, false)", beforeLock, beforeStatement)
	require.NoError(t, db.Raw("SHOW lock_timeout").Scan(&beforeLock).Error)
	require.NoError(t, db.Raw("SHOW statement_timeout").Scan(&beforeStatement).Error)
	require.NoError(t, removePostgresRedundantIndexes(db))
	var afterLock, afterStatement string
	require.NoError(t, db.Raw("SHOW lock_timeout").Scan(&afterLock).Error)
	require.NoError(t, db.Raw("SHOW statement_timeout").Scan(&afterStatement).Error)
	assert.Equal(t, beforeLock, afterLock)
	assert.Equal(t, beforeStatement, afterStatement)
	// A canceled database context should not be used by the cleanup's dedicated
	// maintenance connection or leak cancellation into subsequent requests.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	require.NoError(t, removePostgresRedundantIndexes(db.WithContext(ctx)))
	var result int
	require.NoError(t, db.Raw("SELECT 1").Scan(&result).Error)
	assert.Equal(t, 1, result)
}

func TestPostgresRedundantIndexCleanupLockFailureIsRetryable(t *testing.T) {
	db, _ := openQueryAuditTestDatabase(t, "postgres", false)
	require.False(t, db.Migrator().HasTable(&User{}))
	require.NoError(t, db.AutoMigrate(&postgresIndexLegacyUser{}))
	t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&User{})) })
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(2)
	tx := db.Begin()
	require.NoError(t, tx.Error)
	defer tx.Rollback()
	require.NoError(t, tx.Exec("LOCK TABLE users IN ACCESS EXCLUSIVE MODE").Error)
	assert.Error(t, removePostgresRedundantIndexes(db), "maintenance must stop waiting for a busy table")
	require.NoError(t, tx.Rollback().Error)
	// A timed-out concurrent DROP may leave an invalid ordinary index. The
	// protected unique index remains authoritative and the next attempt retries.
	assert.True(t, db.Migrator().HasIndex(&User{}, "uni_users_username"))
	require.NoError(t, removePostgresRedundantIndexes(db))
	assert.False(t, db.Migrator().HasIndex(&User{}, "idx_users_username"))
	user := User{Username: "after-lock-failure", Password: "unchanged", AffCode: "after-lock-aff"}
	require.NoError(t, db.Create(&user).Error)
	assert.Error(t, db.Create(&User{Username: user.Username, Password: "other", AffCode: "different-aff"}).Error)
}

func TestPostgresRedundantIndexRequiresLiveUniqueReplacement(t *testing.T) {
	for _, replacement := range []string{
		"missing",
		"ordinary",
		"partial",
	} {
		t.Run(replacement, func(t *testing.T) {
			db, _ := openQueryAuditTestDatabase(t, "postgres", false)
			require.False(t, db.Migrator().HasTable(&User{}))
			require.NoError(t, db.AutoMigrate(&postgresIndexLegacyUser{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&User{})) })
			require.NoError(t, db.Exec("ALTER TABLE users DROP CONSTRAINT uni_users_username").Error)
			switch replacement {
			case "ordinary":
				require.NoError(t, db.Exec("CREATE INDEX uni_users_username ON users (username)").Error)
			case "partial":
				require.NoError(t, db.Exec("CREATE UNIQUE INDEX uni_users_username ON users (username) WHERE username <> ''").Error)
			}
			require.NoError(t, removePostgresRedundantIndexes(db))
			assert.True(t, db.Migrator().HasIndex(&User{}, "idx_users_username"))
		})
	}
}

type queryAuditDatabaseIndex struct {
	Columns []string
	Unique  bool
}

func queryAuditDatabaseIndexes(t *testing.T, db *gorm.DB, table string) map[string]queryAuditDatabaseIndex {
	t.Helper()
	result := make(map[string]queryAuditDatabaseIndex)
	if db.Dialector.Name() == "postgres" {
		// The pinned GORM PostgreSQL driver reports attribute/table order in
		// GetIndexes, not index-key order. Read indkey ordinality explicitly.
		var columns []struct {
			Name       string
			IsUnique   bool
			ColumnName string
		}
		require.NoError(t, db.Raw(`SELECT idx.relname AS name, i.indisunique AS is_unique, a.attname AS column_name
			FROM pg_class tbl JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
			JOIN pg_index i ON i.indrelid = tbl.oid JOIN pg_class idx ON idx.oid = i.indexrelid
			JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS key(attnum, position) ON true
			JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = key.attnum
			WHERE ns.nspname = current_schema() AND tbl.relname = ?
			ORDER BY idx.relname, key.position`, table).Scan(&columns).Error)
		for _, column := range columns {
			definition := result[column.Name]
			definition.Unique = column.IsUnique
			definition.Columns = append(definition.Columns, column.ColumnName)
			result[column.Name] = definition
		}
		return result
	}
	if db.Dialector.Name() != "sqlite" {
		indexes, err := db.Migrator().GetIndexes(table)
		require.NoError(t, err)
		for _, index := range indexes {
			unique, known := index.Unique()
			require.True(t, known)
			result[index.Name()] = queryAuditDatabaseIndex{Columns: index.Columns(), Unique: unique}
		}
		return result
	}
	var indexes []struct {
		Name   string
		Unique int
	}
	require.NoError(t, db.Raw("PRAGMA index_list('"+table+"')").Scan(&indexes).Error)
	for _, index := range indexes {
		var columns []struct{ Name string }
		require.NoError(t, db.Raw("PRAGMA index_info('"+index.Name+"')").Scan(&columns).Error)
		definition := queryAuditDatabaseIndex{Unique: index.Unique == 1}
		for _, column := range columns {
			definition.Columns = append(definition.Columns, column.Name)
		}
		result[index.Name] = definition
	}
	return result
}
