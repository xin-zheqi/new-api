package relay

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupMidjourneyRPM(t *testing.T) *gorm.DB {
	t.Helper()
	database := setupRelayChannelDB(t)
	require.NoError(t, database.AutoMigrate(&model.Midjourney{}))
	server := miniredis.RunT(t)
	previousRedis, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
	common.RedisEnabled = true
	t.Cleanup(func() {
		require.NoError(t, common.RDB.Close())
		common.RDB, common.RedisEnabled = previousRedis, previousEnabled
	})
	require.NoError(t, common.RedisHSetObj("user:901", &model.UserBase{
		Id: 901, Quota: 1000000, AuthVersion: 1, CacheSchema: 2,
	}, time.Minute))
	previousPrices := ratio_setting.ModelPrice2JSONString()
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"mj_imagine":0.1}`))
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices))
	})
	service.InitHttpClient()
	return database
}

func TestMidjourneyRPMRejectedBeforeTaskOrBilling(t *testing.T) {
	for _, tc := range []struct {
		name string
		mode int
		body string
	}{
		{"imagine", relayconstant.RelayModeMidjourneyImagine, `{"prompt":"test"}`},
		{"swap face", relayconstant.RelayModeSwapFace, `{"sourceBase64":"source","targetBase64":"target"}`},
		{"origin channel", relayconstant.RelayModeMidjourneyChange, `{"taskId":"origin","action":"UPSCALE","index":1}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			database := setupMidjourneyRPM(t)
			var sends atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				sends.Add(1)
				_, _ = w.Write([]byte(`{"code":4,"description":"test rejection"}`))
			}))
			defer upstream.Close()
			channel := &model.Channel{Id: 902, Status: common.ChannelStatusEnabled, BaseURL: &upstream.URL}
			channel.SetOtherSettings(kitdto.ChannelOtherSettings{RPMLimit: 1})
			require.NoError(t, database.Create(channel).Error)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/imagine", strings.NewReader(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			c.Set("channel_id", channel.Id)
			c.Set("base_url", upstream.URL)
			common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, channel.GetOtherSettings())
			info := &relaycommon.RelayInfo{UserId: 901, OriginModelName: "mj_imagine", UsingGroup: "default", RelayMode: tc.mode}
			var initialTasks int64
			if tc.name == "origin channel" {
				require.NoError(t, database.Create(&model.Midjourney{UserId: 901, MjId: "origin", Status: "SUCCESS", ChannelId: channel.Id}).Error)
				initialTasks = 1
				// The initially selected unlimited candidate must not bypass the origin channel limit.
				c.Set("channel_id", 903)
				common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, kitdto.ChannelOtherSettings{})
			}
			require.Nil(t, service.AcquireChannelRPM(c.Request.Context(), channel.Id, 1))
			var response *dto.MidjourneyResponse
			if tc.mode == relayconstant.RelayModeSwapFace {
				response = RelaySwapFace(c, info)
			} else {
				response = RelayMidjourneySubmit(c, info)
			}
			require.NotNil(t, response)
			require.NotNil(t, info.LastError, response.Description)
			assert.True(t, service.IsChannelRPMExceeded(info.LastError))
			assert.Zero(t, sends.Load())
			assert.False(t, c.Writer.Written())
			var tasks int64
			require.NoError(t, database.Model(&model.Midjourney{}).Count(&tasks).Error)
			assert.Equal(t, initialTasks, tasks)
			quota, err := model.GetUserQuota(901, false)
			require.NoError(t, err)
			assert.Equal(t, 1000000, quota)
			stored, err := model.GetChannelById(channel.Id, true)
			require.NoError(t, err)
			assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
			assert.Zero(t, stored.UsedQuota)
		})
	}
}

func TestMidjourneyRPMAuxiliaryCallsBypassGenerationLimit(t *testing.T) {
	for _, imageSeed := range []bool{false, true} {
		name := "upload"
		if imageSeed {
			name = "image seed lookup"
		}
		t.Run(name, func(t *testing.T) {
			database := setupMidjourneyRPM(t)
			var sends atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				sends.Add(1)
				_, _ = w.Write([]byte(`{"code":4,"description":"test rejection"}`))
			}))
			defer upstream.Close()
			channel := &model.Channel{Id: 904, Status: common.ChannelStatusEnabled, BaseURL: &upstream.URL}
			channel.SetOtherSettings(kitdto.ChannelOtherSettings{RPMLimit: 1})
			require.NoError(t, database.Create(channel).Error)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Set("id", 901)
			c.Set("channel_id", channel.Id)
			c.Set("base_url", upstream.URL)
			common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, channel.GetOtherSettings())
			if imageSeed {
				require.NoError(t, database.Create(&model.Midjourney{UserId: 901, MjId: "seed", ChannelId: channel.Id}).Error)
				c.Params = gin.Params{{Key: "id", Value: "seed"}}
				c.Request = httptest.NewRequest(http.MethodGet, "/mj/task/seed/image-seed", nil)
			} else {
				c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/upload-discord-images", strings.NewReader(`{"base64Array":["image"]}`))
				c.Request.Header.Set("Content-Type", "application/json")
				t.Cleanup(func() { common.CleanupBodyStorage(c) })
			}
			require.Nil(t, service.AcquireChannelRPM(c.Request.Context(), channel.Id, 1))
			if imageSeed {
				require.Nil(t, RelayMidjourneyTaskImageSeed(c))
			} else {
				require.Nil(t, RelayMidjourneySubmit(c, &relaycommon.RelayInfo{UserId: 901, OriginModelName: "mj_imagine", UsingGroup: "default", RelayMode: relayconstant.RelayModeMidjourneyUpload}))
			}
			assert.Equal(t, int32(1), sends.Load())
			assert.True(t, service.IsChannelRPMExceeded(service.AcquireChannelRPM(c.Request.Context(), channel.Id, 1)))
		})
	}
}
