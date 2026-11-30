package model

import (
	"errors"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestHotpathProjectionDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
			tables := []interface{}{&User{}, &Token{}, &UserSubscription{}, &SubscriptionPlan{}}
			for _, table := range tables {
				require.False(t, db.Migrator().HasTable(table), "requires an isolated database")
			}
			require.NoError(t, db.AutoMigrate(tables...))
			previousDB, previousType, previousRedis := DB, common.MainDatabaseType(), common.RedisEnabled
			DB, common.RedisEnabled = db, false
			common.SetMainDatabaseType(common.DatabaseType(engine))
			initCol()
			t.Cleanup(func() {
				DB, common.RedisEnabled = previousDB, previousRedis
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(tables...))
			})

			t.Run("authentication_cache_keeps_authoritative_fields_and_fences", func(t *testing.T) {
				user := User{Username: "projected-user", Password: "preserve-password", AffCode: "projected-user", Group: "research", Quota: 123, Email: "user@example.test", Status: common.UserStatusDisabled, Role: common.RoleAdminUser, AuthVersion: 3, Setting: `{"language":"en","webhook_url":"https://private.example.test"}`}
				require.NoError(t, db.Create(&user).Error)
				base, err := GetUserCache(user.Id)
				require.NoError(t, err)
				assert.Equal(t, user.ToBaseUser(), base)
				assert.NotContains(t, base.Setting, "private.example.test")
				_, err = GetUserCache(0)
				assert.Error(t, err)
				useUserCacheMiniRedis(t)
				base, err = GetUserCache(user.Id)
				require.NoError(t, err)
				assert.Equal(t, user.ToBaseUser(), base)
				require.NoError(t, SetUserAuthVersionFence(user.Id, user.AuthVersion+1))
				_, err = GetUserCache(user.Id)
				assert.ErrorIs(t, err, ErrUserAuthCachePending)
				require.NoError(t, db.Delete(&user).Error)
				require.NoError(t, invalidateUserCache(user.Id))
				_, err = GetUserCache(user.Id)
				assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
			})

			t.Run("period_reservation_and_settlement_preserve_token_configuration", func(t *testing.T) {
				allowed := "192.0.2.1"
				token := Token{UserId: 42, Key: "projected-period-token", Name: "unchanged-name", Status: common.TokenStatusEnabled, RemainQuota: 999, UsedQuota: 10, UnlimitedQuota: true, ModelLimitsEnabled: true, ModelLimits: "model-a,model-b", AllowIps: &allowed, Group: "research", QuotaPeriod: QuotaPeriodDay, QuotaPeriodLimit: 100, QuotaPeriodUsed: 90, QuotaPeriodStart: QuotaPeriodStart(QuotaPeriodDay, time.Now().AddDate(0, 0, -1))}
				require.NoError(t, db.Create(&token).Error)
				reserved, err := TryReserveTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, 25)
				require.NoError(t, err)
				assert.True(t, reserved)
				reserved, err = TryReserveTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, 80)
				require.NoError(t, err)
				assert.False(t, reserved)
				require.NoError(t, AdjustTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, -10))
				var stored Token
				require.NoError(t, db.First(&stored, token.Id).Error)
				token.QuotaPeriodUsed = 15
				token.QuotaPeriodStart = QuotaPeriodStart(QuotaPeriodDay, time.Now())
				token.AccessedTime = stored.AccessedTime
				assert.Equal(t, token, stored)
				require.NoError(t, AdjustTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, 200))
				reserved, err = TryReserveTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, 0)
				require.NoError(t, err)
				assert.False(t, reserved)
				require.NoError(t, db.Delete(&token).Error)
				_, err = TryReserveTokenPeriodQuota(token.Id, token.Key, QuotaPeriodDay, 1)
				assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
			})

			t.Run("subscription_admission_and_title_snapshot_preserve_contracts", func(t *testing.T) {
				now := common.GetTimestamp()
				rows := []UserSubscription{
					{UserId: 42, Status: "expired", EndTime: now + 3600, AllowWalletOverflow: false},
					{UserId: 42, Status: "active", EndTime: now - 3600, AllowWalletOverflow: false},
					{UserId: 43, Status: "active", EndTime: now + 3600, AllowWalletOverflow: false},
					{UserId: 42, Status: "active", EndTime: now + 3600, AllowWalletOverflow: true, PlanId: 31, PlanTitleSnapshot: " frozen title "},
				}
				require.NoError(t, db.Create(&rows).Error)
				for _, tc := range []struct {
					id               int
					active, overflow bool
				}{{42, true, true}, {43, true, false}, {44, false, true}} {
					active, err := HasActiveUserSubscription(tc.id)
					require.NoError(t, err)
					assert.Equal(t, tc.active, active)
					overflow, err := UserActiveSubscriptionsAllowWalletOverflow(tc.id)
					require.NoError(t, err)
					assert.Equal(t, tc.overflow, overflow)
				}
				require.NoError(t, getSubscriptionPlanInfoCache().Purge())
				t.Cleanup(func() { assert.NoError(t, getSubscriptionPlanInfoCache().Purge()) })
				info, err := GetSubscriptionPlanInfoByUserSubscriptionId(rows[3].Id)
				require.NoError(t, err)
				assert.Equal(t, &SubscriptionPlanInfo{PlanId: 31, PlanTitle: "frozen title"}, info)
				plan := SubscriptionPlan{Id: 32, Title: "legacy title"}
				require.NoError(t, db.Create(&plan).Error)
				InvalidateSubscriptionPlanCache(plan.Id)
				legacy := UserSubscription{UserId: 44, PlanId: plan.Id}
				require.NoError(t, db.Create(&legacy).Error)
				info, err = GetSubscriptionPlanInfoByUserSubscriptionId(legacy.Id)
				require.NoError(t, err)
				assert.Equal(t, &SubscriptionPlanInfo{PlanId: plan.Id, PlanTitle: plan.Title}, info)
				require.NoError(t, db.Callback().Query().Before("gorm:query").Register("projection:database_failure", func(tx *gorm.DB) { tx.AddError(errors.New("database unavailable")) }))
				_, err = HasActiveUserSubscription(42)
				assert.Error(t, err)
				_, err = UserActiveSubscriptionsAllowWalletOverflow(42)
				assert.Error(t, err)
				require.NoError(t, db.Callback().Query().Remove("projection:database_failure"))
			})
		})
	}
}
