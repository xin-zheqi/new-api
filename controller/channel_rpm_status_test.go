package controller

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func channelRPMStatusContext(t *testing.T, path string, payload any) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	body, err := common.Marshal(payload)
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPut, path, bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", 1)
	c.Set("role", common.RoleRootUser)
	return c, recorder
}

func TestChannelRPMEnableResetsEnabledChannels(t *testing.T) {
	for _, cached := range []bool{false, true} {
		t.Run(fmt.Sprintf("cache=%t", cached), func(t *testing.T) {
			db := requestPolicyRoutingDB(t, "sqlite", "")
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.Log{}))
			require.NoError(t, db.Create(&model.User{Id: 1, Username: "rpm-status-root", Role: common.RoleRootUser}).Error)
			server := miniredis.RunT(t)
			client := redis.NewClient(&redis.Options{Addr: server.Addr()})
			previousClient := common.RDB
			common.RDB, common.RedisEnabled = client, true
			t.Cleanup(func() {
				require.NoError(t, client.Close())
				common.RDB = previousClient
			})
			channels := make([]*model.Channel, 0, 3)
			for id := 1; id <= 3; id++ {
				channel := &model.Channel{Id: id, Name: fmt.Sprintf("rpm-status-%d", id), Key: "fixture", Type: 1, Status: common.ChannelStatusEnabled, Models: "policy-test", Group: "default", OtherSettings: `{"rpm_limit":1}`}
				require.NoError(t, db.Create(channel).Error)
				require.NoError(t, channel.AddAbilities(db))
				require.Nil(t, service.AcquireChannelRPM(context.Background(), id, 1))
				channels = append(channels, channel)
			}
			common.MemoryCacheEnabled = cached
			model.InitChannelCache()
			c, recorder := channelRPMStatusContext(t, "/api/channel/1/status", ChannelStatusRequest{Status: common.ChannelStatusEnabled})
			c.Params = gin.Params{{Key: "id", Value: "1"}}
			UpdateChannelStatus(c)
			var result struct {
				Success bool `json:"success"`
				Changed bool `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
			require.True(t, result.Success, recorder.Body.String())
			assert.False(t, result.Changed, "an already-enabled channel can reset its window without a status transition")
			states, err := service.GetChannelRPMStates(context.Background(), channels)
			require.NoError(t, err)
			assert.False(t, states[1].Limited)
			assert.True(t, states[2].Limited)
			assert.True(t, states[3].Limited)
			require.Nil(t, service.AcquireChannelRPM(context.Background(), 1, 1), "the next generation can be admitted immediately")

			c, recorder = channelRPMStatusContext(t, "/api/channel/status", ChannelStatusBatchRequest{Ids: []int{1, 2}, Status: common.ChannelStatusEnabled})
			BatchUpdateChannelStatus(c)
			var batchResult struct {
				Success   bool `json:"success"`
				Changed   int  `json:"data"`
				Succeeded int  `json:"succeeded"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &batchResult))
			require.True(t, batchResult.Success, recorder.Body.String())
			assert.Zero(t, batchResult.Changed)
			assert.Equal(t, 2, batchResult.Succeeded, "resetting an enabled channel is a successful enable action")
			states, err = service.GetChannelRPMStates(context.Background(), channels)
			require.NoError(t, err)
			assert.False(t, states[1].Limited)
			assert.False(t, states[2].Limited)
			assert.True(t, states[3].Limited, "batch reset must leave unrelated channels alone")
			for _, channel := range channels {
				var stored model.Channel
				require.NoError(t, db.First(&stored, channel.Id).Error)
				assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
				assert.Equal(t, "fixture", stored.Key)
			}
		})
	}
}

func TestChannelRPMTagEnableResetsOnlyMatchingChannels(t *testing.T) {
	db := requestPolicyRoutingDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Log{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "rpm-status-root", Role: common.RoleRootUser}).Error)
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	previousClient := common.RDB
	common.RDB, common.RedisEnabled = client, true
	t.Cleanup(func() {
		_ = client.Close()
		common.RDB = previousClient
	})
	channels := make([]*model.Channel, 0, 3)
	for id := 1; id <= 3; id++ {
		tag := "selected"
		if id == 3 {
			tag = "unrelated"
		}
		channel := &model.Channel{Id: id, Key: "fixture", Status: common.ChannelStatusEnabled, Models: "policy-test", Group: "default", Tag: &tag, OtherSettings: `{"rpm_limit":1}`}
		require.NoError(t, db.Create(channel).Error)
		require.NoError(t, channel.AddAbilities(db))
		require.Nil(t, service.AcquireChannelRPM(context.Background(), id, 1))
		channels = append(channels, channel)
	}
	c, recorder := channelRPMStatusContext(t, "/api/channel/tag/enabled", ChannelTag{Tag: "selected"})
	EnableTagChannels(c)
	var result struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
	require.True(t, result.Success, recorder.Body.String())
	states, err := service.GetChannelRPMStates(context.Background(), channels)
	require.NoError(t, err)
	assert.False(t, states[1].Limited)
	assert.False(t, states[2].Limited)
	assert.True(t, states[3].Limited)

	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 1).Update("status", common.ChannelStatusManuallyDisabled).Error)
	require.NoError(t, client.Close())
	c, recorder = channelRPMStatusContext(t, "/api/channel/tag/enabled", ChannelTag{Tag: "selected"})
	EnableTagChannels(c)
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
	assert.False(t, result.Success)
	var stored model.Channel
	require.NoError(t, db.First(&stored, 1).Error)
	assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
}

func TestChannelRPMEnableRequiresSuccessfulReset(t *testing.T) {
	for _, batch := range []bool{false, true} {
		t.Run(fmt.Sprintf("batch=%t", batch), func(t *testing.T) {
			db := requestPolicyRoutingDB(t, "sqlite", "")
			channel := &model.Channel{Id: 1, Key: "fixture", Status: common.ChannelStatusManuallyDisabled, Models: "policy-test", OtherSettings: `{"rpm_limit":1}`}
			require.NoError(t, db.Create(channel).Error)
			server := miniredis.RunT(t)
			client := redis.NewClient(&redis.Options{Addr: server.Addr()})
			require.NoError(t, client.Close())
			previousClient := common.RDB
			common.RDB, common.RedisEnabled = client, true
			t.Cleanup(func() { common.RDB = previousClient })
			c, recorder := channelRPMStatusContext(t, "/api/channel/1/status", ChannelStatusRequest{Status: common.ChannelStatusEnabled})
			c.Params = gin.Params{{Key: "id", Value: "1"}}
			if batch {
				c, recorder = channelRPMStatusContext(t, "/api/channel/status", ChannelStatusBatchRequest{Ids: []int{1}, Status: common.ChannelStatusEnabled})
				BatchUpdateChannelStatus(c)
			} else {
				UpdateChannelStatus(c)
			}
			var result struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
			assert.False(t, result.Success, "reset failures must not be reported as a successful enable")
			var stored model.Channel
			require.NoError(t, db.First(&stored, channel.Id).Error)
			assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
		})
	}
}

func TestChannelRPMEnableUnlimitedSkipsRedis(t *testing.T) {
	db := requestPolicyRoutingDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Log{}))
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "rpm-status-root", Role: common.RoleRootUser}).Error)
	channel := &model.Channel{Id: 1, Key: "fixture", Status: common.ChannelStatusEnabled, Models: "policy-test"}
	require.NoError(t, db.Create(channel).Error)
	previousClient := common.RDB
	common.RDB, common.RedisEnabled = nil, false
	t.Cleanup(func() { common.RDB = previousClient })
	c, recorder := channelRPMStatusContext(t, "/api/channel/1/status", ChannelStatusRequest{Status: common.ChannelStatusEnabled})
	c.Params = gin.Params{{Key: "id", Value: "1"}}
	UpdateChannelStatus(c)
	var result struct {
		Success bool `json:"success"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
	assert.True(t, result.Success, recorder.Body.String())
}
