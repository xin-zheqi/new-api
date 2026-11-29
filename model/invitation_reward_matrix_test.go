package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestInvitationRewardDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
			logDB, _ := openWorkspaceActivityTestDatabase(t, engine, true)
			for _, table := range []any{&User{}, &Option{}} {
				require.False(t, db.Migrator().HasTable(table), "requires an empty dedicated test database")
			}
			require.False(t, logDB.Migrator().HasTable(&Log{}))
			require.NoError(t, db.AutoMigrate(&User{}, &Option{}))
			require.NoError(t, logDB.AutoMigrate(&Log{}))
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&User{}, &Option{}))
				assert.NoError(t, logDB.Migrator().DropTable(&Log{}))
			})
			previousDB, previousLogDB := DB, LOG_DB
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			previousRewards := common.IsInvitationRewardEnabled()
			previousNew, previousInviter, previousInvitee := common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee
			previousRedis := common.RedisEnabled
			previousCompliance := *operation_setting.GetPaymentSetting()
			common.OptionMapRWMutex.Lock()
			previousOptions := common.OptionMap
			common.OptionMap = make(map[string]string)
			common.OptionMapRWMutex.Unlock()
			DB, LOG_DB = db, logDB
			common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
			initCol()
			common.RedisEnabled = false
			common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = 11, 20, 30
			operation_setting.GetPaymentSetting().ComplianceConfirmed = true
			operation_setting.GetPaymentSetting().ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion
			t.Cleanup(func() {
				DB, LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMainType, previousLogType)
				initCol()
				common.SetInvitationRewardEnabled(previousRewards)
				common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = previousNew, previousInviter, previousInvitee
				common.RedisEnabled = previousRedis
				*operation_setting.GetPaymentSetting() = previousCompliance
				common.OptionMapRWMutex.Lock()
				common.OptionMap = previousOptions
				common.OptionMapRWMutex.Unlock()
			})

			// Disabling only adds one option; existing balances, counts and history
			// survive, including reload of the persisted value on another node.
			inviter := User{Username: "existing-inviter", AffCode: "existing-invitation", Quota: 100, AffQuota: 200, AffHistoryQuota: 350, AffCount: 7}
			require.NoError(t, db.Create(&inviter).Error)
			require.NoError(t, UpdateOption(common.InvitationRewardOption, "false"))
			assert.False(t, common.IsInvitationRewardEnabled())
			value, found, err := GetOptionValue(common.InvitationRewardOption)
			require.NoError(t, err)
			require.True(t, found)
			assert.Equal(t, "false", value)
			common.SetInvitationRewardEnabled(true)
			for range 2 {
				require.NoError(t, updateOptionMap(common.InvitationRewardOption, value))
				assert.False(t, common.IsInvitationRewardEnabled())
			}
			assert.Error(t, UpdateOption(common.InvitationRewardOption, "invalid"))
			value, _, err = GetOptionValue(common.InvitationRewardOption)
			require.NoError(t, err)
			assert.Equal(t, "false", value)

			for _, flow := range []string{"password", "oauth"} {
				for _, scenario := range []struct {
					name       string
					enabled    bool
					compliance bool
					skipReward bool
					rewarded   bool
				}{
					{"disabled", false, true, false, false},
					{"enabled", true, true, false, true},
					{"registration_policy_blocked", true, true, true, false},
					{"compliance_unconfirmed", true, false, false, false},
				} {
					t.Run(flow+"/"+scenario.name, func(t *testing.T) {
						require.NoError(t, UpdateOption(common.InvitationRewardOption, fmt.Sprint(scenario.enabled)))
						operation_setting.GetPaymentSetting().ComplianceConfirmed = scenario.compliance
						var before User
						require.NoError(t, db.First(&before, inviter.Id).Error)
						created := User{Username: flow + "-" + scenario.name, Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", InviterId: inviter.Id}
						policy := RegistrationRewardPolicy{SkipInviteReward: scenario.skipReward}
						if flow == "oauth" {
							require.NoError(t, db.Transaction(func(tx *gorm.DB) error { return created.InsertWithTxAndRewardPolicy(tx, inviter.Id, policy) }))
							created.FinalizeOAuthUserCreationWithRewardPolicy(inviter.Id, policy)
						} else {
							require.NoError(t, created.InsertWithRewardPolicy(inviter.Id, policy))
						}
						var after, invitee User
						require.NoError(t, db.First(&after, inviter.Id).Error)
						require.NoError(t, db.First(&invitee, created.Id).Error)
						assert.Equal(t, before.Quota, after.Quota)
						assert.Equal(t, before.AffCode, after.AffCode)
						assert.Equal(t, inviter.Id, invitee.InviterId)
						expectedQuota, expectedCount := 11, before.AffCount
						expectedAffQuota, expectedHistory := before.AffQuota, before.AffHistoryQuota
						if scenario.rewarded {
							expectedQuota += 30
							expectedCount++
							expectedAffQuota += 20
							expectedHistory += 20
						}
						assert.Equal(t, expectedQuota, invitee.Quota, "initial quota is unaffected by the invitation switch")
						assert.Equal(t, expectedCount, after.AffCount)
						assert.Equal(t, expectedAffQuota, after.AffQuota)
						assert.Equal(t, expectedHistory, after.AffHistoryQuota)
					})
				}
			}
		})
	}
}
