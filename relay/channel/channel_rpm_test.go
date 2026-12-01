package channel

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	appcommon "github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDoRequestChannelRPMRejectsBeforeSendingAndRecovers(t *testing.T) {
	server := miniredis.RunT(t)
	start := time.Unix(1_700_000_000, 0)
	server.SetTime(start)
	previousClient, previousEnabled := appcommon.RDB, appcommon.RedisEnabled
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	appcommon.RDB, appcommon.RedisEnabled = client, true
	t.Cleanup(func() {
		_ = client.Close()
		appcommon.RDB, appcommon.RedisEnabled = previousClient, previousEnabled
	})

	var sends atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		sends.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	info := &relaycommon.RelayInfo{
		UpstreamHTTPClient: upstream.Client(),
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId:            701,
			ChannelOtherSettings: dto.ChannelOtherSettings{RPMLimit: 1},
		},
	}

	// Each transport attempt, including a retry on the same RelayInfo, must
	// acquire independently. A blocked stream may not commit SSE headers.
	for index := range 3 {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{}`))
		req, err := http.NewRequest(http.MethodPost, upstream.URL, strings.NewReader(`{}`))
		require.NoError(t, err)
		if index == 1 {
			info.IsStream = true
		} else {
			info.IsStream = false
		}
		if index == 2 {
			server.SetTime(start.Add(time.Minute))
		}
		resp, err := DoRequest(ctx, req, info)
		if index == 1 {
			require.Nil(t, resp)
			var apiErr *types.NewAPIError
			require.ErrorAs(t, err, &apiErr)
			assert.Equal(t, types.ErrorCodeChannelRPMExceeded, apiErr.GetErrorCode())
			assert.False(t, ctx.Writer.Written())
			assert.Empty(t, recorder.Header().Get("Content-Type"))
			assert.Equal(t, int32(1), sends.Load())
			continue
		}
		require.NoError(t, err)
		require.NotNil(t, resp)
		require.NoError(t, resp.Body.Close())
	}
	assert.Equal(t, int32(2), sends.Load())
}

func TestAcquireChannelRPMZeroLimitAndMissingMetadataBypassRedis(t *testing.T) {
	previousClient, previousEnabled := appcommon.RDB, appcommon.RedisEnabled
	appcommon.RDB, appcommon.RedisEnabled = nil, false
	t.Cleanup(func() { appcommon.RDB, appcommon.RedisEnabled = previousClient, previousEnabled })
	for _, info := range []*relaycommon.RelayInfo{
		nil,
		{},
		{ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 702}},
	} {
		assert.Nil(t, AcquireChannelRPM(nil, info))
	}
}
