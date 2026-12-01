package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMidjourneyRPMLimiterPreservesHTTPStatusAndRoutingOutcome(t *testing.T) {
	for _, endpoint := range []struct {
		path string
		body string
	}{
		{"/mj/submit/imagine", `{"prompt":"test"}`},
		{"/mj/insight-face/swap", `{"sourceBase64":"source","targetBase64":"target"}`},
	} {
		for _, unavailable := range []bool{false, true} {
			name := endpoint.path + "/full"
			status, reason := http.StatusTooManyRequests, "channel_rpm_exhausted"
			if unavailable {
				name = endpoint.path + "/unavailable"
				status, reason = http.StatusServiceUnavailable, "rpm_limiter_unavailable"
			}
			t.Run(name, func(t *testing.T) {
				db := requestPolicyRoutingDB(t, "sqlite", "")
				require.NoError(t, db.AutoMigrate(&model.Midjourney{}))
				server := miniredis.RunT(t)
				client := redis.NewClient(&redis.Options{Addr: server.Addr()})
				previousClient := common.RDB
				common.RDB, common.RedisEnabled = client, true
				t.Cleanup(func() {
					require.NoError(t, client.Close())
					common.RDB = previousClient
				})
				require.NoError(t, common.RedisHSetObj("user:901", &model.UserBase{Id: 901, Quota: 1000000, AuthVersion: 1, CacheSchema: 2}, time.Minute))
				previousPrices := ratio_setting.ModelPrice2JSONString()
				require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"mj_imagine":0.1}`))
				t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPrices)) })
				service.InitHttpClient()
				channel := &model.Channel{Id: 902, Status: common.ChannelStatusEnabled}
				channel.SetOtherSettings(kitdto.ChannelOtherSettings{RPMLimit: 1})
				require.NoError(t, db.Create(channel).Error)
				require.Nil(t, service.AcquireChannelRPM(context.Background(), channel.Id, 1))
				if unavailable {
					keys, err := client.Keys(context.Background(), "newapi:channel-rpm:*").Result()
					require.NoError(t, err)
					require.Len(t, keys, 1)
					require.NoError(t, client.Set(context.Background(), keys[0], "wrong-type", time.Minute).Err())
				}
				recorder := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(recorder)
				c.Request = httptest.NewRequest(http.MethodPost, endpoint.path, strings.NewReader(endpoint.body))
				c.Request.Header.Set("Content-Type", "application/json")
				t.Cleanup(func() { common.CleanupBodyStorage(c) })
				c.Set("channel_id", channel.Id)
				c.Set("base_url", "http://127.0.0.1:1")
				c.Set("auto_ban", true)
				common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, channel.GetOtherSettings())
				common.SetContextKey(c, constant.ContextKeyUserId, 901)
				common.SetContextKey(c, constant.ContextKeyOriginalModel, "mj_imagine")
				common.SetContextKey(c, constant.ContextKeyUsingGroup, "default")

				RelayMidjourney(c)

				assert.Equal(t, status, recorder.Code, recorder.Body.String())
				var response struct {
					Type string `json:"type"`
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
				assert.Equal(t, "new_api_error", response.Type)
				events := service.RequestPolicy(c).Events()
				require.Len(t, events, 3, "local admission must not append a generic upstream failure")
				assert.Equal(t, status, events[2].Status)
				assert.Equal(t, reason, events[2].Decision.Reason)
				assert.Equal(t, "unchanged", events[2].Health)
				stored, err := model.GetChannelById(channel.Id, true)
				require.NoError(t, err)
				assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
			})
		}
	}
}
