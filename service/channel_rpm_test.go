package service

import (
	"context"
	"net/http"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withChannelRPMRedis(t *testing.T) *miniredis.Miniredis {
	t.Helper()
	server := miniredis.RunT(t)
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
	common.RedisEnabled = true
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RDB, common.RedisEnabled = previousClient, previousEnabled
	})
	return server
}

func TestAcquireChannelRPMEnforcesRollingLimit(t *testing.T) {
	server := withChannelRPMRedis(t)
	ctx := context.Background()
	for range 2 {
		require.Nil(t, AcquireChannelRPM(ctx, 11, 2))
	}
	err := AcquireChannelRPM(ctx, 11, 2)
	require.NotNil(t, err)
	assert.Equal(t, http.StatusTooManyRequests, err.StatusCode)
	assert.True(t, IsChannelRPMExceeded(err))
	// A different channel has an independent window.
	require.Nil(t, AcquireChannelRPM(ctx, 12, 2))
	keys, keysErr := common.RDB.Keys(ctx, "newapi:channel-rpm:*").Result()
	require.NoError(t, keysErr)
	assert.Len(t, keys, 2)
	assert.Positive(t, server.TTL(keys[0]))
}

func TestAcquireChannelRPMWindowExpires(t *testing.T) {
	server := withChannelRPMRedis(t)
	ctx := context.Background()
	start := time.Unix(1_700_000_000, 0)
	server.SetTime(start)
	require.Nil(t, AcquireChannelRPM(ctx, 21, 1))
	server.SetTime(start.Add(channelRPMWindow - time.Millisecond))
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 21, 1)))
	server.SetTime(start.Add(channelRPMWindow))
	require.Nil(t, AcquireChannelRPM(ctx, 21, 1))
	assert.Equal(t, 1, len(server.Keys()))
	server.FastForward(channelRPMKeyTTL)
	assert.Empty(t, server.Keys(), "idle counters are deleted completely")
}

func TestAcquireChannelRPMRejectDoesNotExtendIdleTTL(t *testing.T) {
	server := withChannelRPMRedis(t)
	ctx := context.Background()
	require.Nil(t, AcquireChannelRPM(ctx, 31, 1))
	key := channelRPMKey(31)
	server.FastForward(30 * time.Second)
	before := server.TTL(key)
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 31, 1)))
	assert.Equal(t, before, server.TTL(key))
}

func TestAcquireChannelRPMConcurrentAdmissions(t *testing.T) {
	withChannelRPMRedis(t)
	ctx := context.Background()
	results := make(chan bool, 20)
	var wg sync.WaitGroup
	for range cap(results) {
		wg.Go(func() { results <- AcquireChannelRPM(ctx, 41, 7) == nil })
	}
	wg.Wait()
	close(results)
	allowed := 0
	for ok := range results {
		if ok {
			allowed++
		}
	}
	assert.Equal(t, 7, allowed)
}

func TestAcquireChannelRPMNamespaceIsolation(t *testing.T) {
	withChannelRPMRedis(t)
	ctx := context.Background()
	t.Setenv(channelRPMNamespaceEnv, "deployment-a")
	require.Nil(t, AcquireChannelRPM(ctx, 51, 1))
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 51, 1)))
	t.Setenv(channelRPMNamespaceEnv, "deployment-b")
	require.Nil(t, AcquireChannelRPM(ctx, 51, 1))
}

func TestChannelRPMAdmissionReplayIsIdempotent(t *testing.T) {
	withChannelRPMRedis(t)
	ctx := context.Background()
	key := channelRPMKey(61)
	for range 2 {
		allowed, err := channelRPMScript.Run(ctx, common.RDB, []string{key},
			channelRPMWindow.Milliseconds(), "same-attempt", 1, int(channelRPMKeyTTL/time.Second)).Int()
		require.NoError(t, err)
		assert.Equal(t, 1, allowed)
	}
	count, err := common.RDB.ZCard(ctx, key).Result()
	require.NoError(t, err)
	assert.EqualValues(t, 1, count, "a replay after a lost Redis reply keeps the original admission")
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 61, 1)))
}

func TestAcquireChannelRPMConfigurationAndFailureClosed(t *testing.T) {
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB, common.RedisEnabled = nil, false
	t.Cleanup(func() { common.RDB, common.RedisEnabled = previousClient, previousEnabled })
	assert.Nil(t, AcquireChannelRPM(context.Background(), 1, 0))
	err := AcquireChannelRPM(context.Background(), 1, -1)
	require.NotNil(t, err)
	assert.Equal(t, http.StatusBadRequest, err.StatusCode)
	err = AcquireChannelRPM(context.Background(), 1, 1)
	require.NotNil(t, err)
	assert.Equal(t, http.StatusServiceUnavailable, err.StatusCode)
	assert.True(t, IsChannelRPMUnavailable(err))
	err = AcquireChannelRPM(context.Background(), 1, MaxChannelRPM+1)
	require.NotNil(t, err)
	assert.Equal(t, http.StatusBadRequest, err.StatusCode)
}

func TestAcquireChannelRPMRedisFailureIsClosed(t *testing.T) {
	withChannelRPMRedis(t)
	ctx := context.Background()
	require.NoError(t, common.RDB.Set(ctx, channelRPMKey(71), "wrong-type", time.Minute).Err())
	err := AcquireChannelRPM(ctx, 71, 1)
	require.NotNil(t, err)
	assert.True(t, IsChannelRPMUnavailable(err))
	assert.Equal(t, http.StatusServiceUnavailable, err.StatusCode)
	require.NoError(t, common.RDB.Close())
	assert.True(t, IsChannelRPMUnavailable(AcquireChannelRPM(ctx, 72, 1)))
}

func TestAcquireChannelRPMRealRedis(t *testing.T) {
	addr := os.Getenv("TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("TEST_REDIS_ADDR not configured; use an isolated test Redis")
	}
	client := redis.NewClient(&redis.Options{Addr: addr})
	ctx := context.Background()
	require.NoError(t, client.Ping(ctx).Err())
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB, common.RedisEnabled = client, true
	t.Setenv(channelRPMNamespaceEnv, "test-"+common.GetUUID())
	key := channelRPMKey(81)
	t.Cleanup(func() {
		require.NoError(t, client.Del(ctx, key).Err())
		require.NoError(t, client.Close())
		common.RDB, common.RedisEnabled = previousClient, previousEnabled
	})
	now, err := client.Time(ctx).Result()
	require.NoError(t, err)
	require.NoError(t, client.ZAdd(ctx, key, &redis.Z{Score: float64(now.Add(-61 * time.Second).UnixMilli()), Member: "expired"}).Err())
	require.Nil(t, AcquireChannelRPM(ctx, 81, 1))
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 81, 1)))
	require.NoError(t, client.ScriptFlush(ctx).Err())
	require.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 81, 1)), "NOSCRIPT fallback preserves the existing window")
	count, err := client.ZCard(ctx, key).Result()
	require.NoError(t, err)
	assert.EqualValues(t, 1, count)
}
