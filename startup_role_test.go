package main

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestInitChannelCacheForStartupRespectsNodeRole(t *testing.T) {
	for _, master := range []bool{false, true} {
		name := "slave"
		if master {
			name = "master"
		}
		t.Run(name, func(t *testing.T) {
			db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
			previousDB, previousMaster, previousCache := model.DB, common.IsMasterNode, common.MemoryCacheEnabled
			previousType := common.MainDatabaseType()
			model.DB, common.IsMasterNode, common.MemoryCacheEnabled = db, master, true
			common.SetMainDatabaseType(common.DatabaseTypeSQLite)
			t.Cleanup(func() {
				model.DB, common.IsMasterNode, common.MemoryCacheEnabled = previousDB, previousMaster, previousCache
				common.SetMainDatabaseType(previousType)
			})

			channel := model.Channel{Id: 7, Status: common.ChannelStatusEnabled, Key: "fixture", Group: "default", Models: "test-model"}
			require.NoError(t, db.Create(&channel).Error)
			// A legacy mismatch causes cache construction to panic: the channel's
			// group is absent from abilities. The unrelated row must survive on a
			// replica instead of triggering a destructive shared-table rebuild.
			unrelated := model.Ability{Group: "legacy", Model: "old-model", ChannelId: 99, Enabled: true}
			require.NoError(t, db.Create(&unrelated).Error)
			err = initChannelCacheForStartup()
			var abilities []model.Ability
			require.NoError(t, db.Find(&abilities).Error)
			require.Len(t, abilities, 1)
			if !master {
				require.ErrorContains(t, err, "slave node")
				assert.Equal(t, unrelated.Group, abilities[0].Group)
				assert.Equal(t, unrelated.Model, abilities[0].Model)
				assert.Equal(t, unrelated.ChannelId, abilities[0].ChannelId)
				// Once the master has repaired the data, normal replica startup
				// builds its local cache and can select the channel as before.
				require.NoError(t, db.Where("1 = 1").Delete(&model.Ability{}).Error)
				require.NoError(t, db.Create(&model.Ability{Group: "default", Model: "test-model", ChannelId: 7, Enabled: true}).Error)
				require.NoError(t, initChannelCacheForStartup())
			} else {
				require.NoError(t, err)
				assert.Equal(t, "default", abilities[0].Group)
				assert.Equal(t, "test-model", abilities[0].Model)
				assert.Equal(t, 7, abilities[0].ChannelId)
			}
			selected, err := model.GetRandomSatisfiedChannel("default", "test-model", 0, nil)
			require.NoError(t, err)
			require.NotNil(t, selected)
			assert.Equal(t, 7, selected.Id)
		})
	}
}
