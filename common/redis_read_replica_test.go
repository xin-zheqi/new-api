package common

import (
	"context"
	"net"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRedisReadReplicaConfiguration(t *testing.T) {
	primary := redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", DB: 3})
	t.Cleanup(func() { _ = primary.Close() })
	t.Setenv("REDIS_READ_REPLICA_ENABLED", "false")
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", "invalid")
	require.NoError(t, initRedisReadReplica(primary))

	t.Setenv("REDIS_READ_REPLICA_ENABLED", "true")
	require.ErrorContains(t, initRedisReadReplica(nil), "requires REDIS_CONN_STRING")
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", "")
	require.ErrorContains(t, initRedisReadReplica(primary), "requires REDIS_READ_REPLICA_CONN_STRING")
	// Malformed URLs must not reveal connection credentials in the error.
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", "http://user:fixture-secret@127.0.0.1:1")
	err := initRedisReadReplica(primary)
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "fixture-secret")
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", "redis://127.0.0.1:1/0")
	require.ErrorContains(t, initRedisReadReplica(primary), "primary's Redis database")
}

func TestRedisObservationWindowCountsNeverModifyRedis(t *testing.T) {
	primaryServer, replicaServer := miniredis.RunT(t), miniredis.RunT(t)
	primary := redis.NewClient(&redis.Options{Addr: primaryServer.Addr()})
	replica := redis.NewClient(&redis.Options{Addr: replicaServer.Addr()})
	oldPrimary, oldEnabled := RDB, RedisEnabled
	RDB, RedisEnabled = primary, true
	oldReplica := redisObservationReplica.Swap(&redisReadReplica{
		primary: primary, client: replica, validUntil: time.Now().Add(time.Minute), healthy: true, checked: true,
	})
	t.Cleanup(func() {
		RDB, RedisEnabled = oldPrimary, oldEnabled
		redisObservationReplica.Store(oldReplica)
		_ = primary.Close()
		_ = replica.Close()
	})

	ctx := context.Background()
	now := time.Unix(1700000000, 0)
	primaryServer.SetTime(now)
	replicaServer.SetTime(now)
	key := "fixture:rpm"
	require.NoError(t, primary.ZAdd(ctx, key,
		&redis.Z{Member: "active-one", Score: float64(now.UnixMilli())},
		&redis.Z{Member: "active-two", Score: float64(now.UnixMilli())},
		&redis.Z{Member: "expired", Score: float64(now.Add(-time.Minute).UnixMilli())},
	).Err())
	require.NoError(t, replica.ZAdd(ctx, key,
		&redis.Z{Member: "expired", Score: float64(now.Add(-time.Minute).UnixMilli())},
	).Err())
	counts, err := RedisObservationWindowCounts(ctx, []string{key, "fixture:missing"}, time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []int64{0, 0}, counts, "an outdated replica can affect observations only")

	// Any replica read failure must fall back with no mutation/pruning on the primary.
	require.NoError(t, replica.Close())
	counts, err = RedisObservationWindowCounts(ctx, []string{key, "fixture:missing"}, time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []int64{2, 0}, counts)
	count, err := primary.ZCard(ctx, key).Result()
	require.NoError(t, err)
	assert.EqualValues(t, 3, count)
}

// Run against dedicated Redis primary/read-replica containers. The pair must
// have no production data and must be configured for native replication.
func TestRedisReadReplicaIntegration(t *testing.T) {
	primaryURL := os.Getenv("NEWAPI_TEST_REDIS_PRIMARY_URL")
	replicaURL := os.Getenv("NEWAPI_TEST_REDIS_REPLICA_URL")
	unrelatedURL := os.Getenv("NEWAPI_TEST_REDIS_UNRELATED_URL")
	if primaryURL == "" || replicaURL == "" || unrelatedURL == "" {
		t.Skip("set the three NEWAPI_TEST_REDIS_*_URL variables for Redis replication integration")
	}
	ctx := context.Background()
	primaryOptions, err := redis.ParseURL(primaryURL)
	require.NoError(t, err)
	primary := redis.NewClient(primaryOptions)
	replicaOptions, err := redis.ParseURL(replicaURL)
	require.NoError(t, err)
	replica := redis.NewClient(replicaOptions)
	unrelatedOptions, err := redis.ParseURL(unrelatedURL)
	require.NoError(t, err)
	unrelated := redis.NewClient(unrelatedOptions)
	oldPrimary, oldEnabled := RDB, RedisEnabled
	RDB, RedisEnabled = primary, true
	oldReplica := redisObservationReplica.Swap(nil)
	t.Cleanup(func() {
		_ = primary.Close()
		_ = replica.Close()
		_ = unrelated.Close()
		if active := redisObservationReplica.Swap(oldReplica); active != nil {
			active.close()
		}
		RDB, RedisEnabled = oldPrimary, oldEnabled
	})
	t.Setenv("REDIS_READ_REPLICA_ENABLED", "true")
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", replicaURL)

	// The same replica must not be trusted against a different master.
	require.NoError(t, initRedisReadReplica(unrelated))
	require.Nil(t, redisObservationReplica.Load().usableClient())
	require.NoError(t, initRedisReadReplica(primary))
	require.NotNil(t, redisObservationReplica.Load().usableClient(), "replica must pass role/identity validation")

	now, err := primary.Time(ctx).Result()
	require.NoError(t, err)
	key := "fixture:redis-read-replica:" + GetUUID()
	t.Cleanup(func() { _ = primary.Del(ctx, key).Err() })
	require.NoError(t, primary.ZAdd(ctx, key,
		&redis.Z{Member: "active", Score: float64(now.UnixMilli())},
		&redis.Z{Member: "expired", Score: float64(now.Add(-time.Minute).UnixMilli())},
	).Err())
	require.Eventually(t, func() bool {
		count, err := replica.ZCard(ctx, key).Result()
		return err == nil && count == 2
	}, 5*time.Second, 20*time.Millisecond)

	// INFO commandstats on each isolated instance verifies that reads really
	// used the replica rather than merely returning replicated values.
	pBefore, err := primary.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	rBefore, err := replica.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	counts, err := RedisObservationWindowCounts(ctx, []string{key}, time.Minute)
	require.NoError(t, err)
	require.Equal(t, []int64{1}, counts)
	pAfter, err := primary.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	rAfter, err := replica.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	assert.Equal(t, commandCalls(t, pBefore, "zcount"), commandCalls(t, pAfter, "zcount"), "primary did not answer the read-only query")
	assert.Equal(t, commandCalls(t, rBefore, "zcount")+1, commandCalls(t, rAfter, "zcount"))

	// Simulate a DNS/load-balancer target change while the topology check is
	// still current. A new socket to an unrelated Redis must fail before TIME.
	identity, err := replicationInfo(ctx, primary)
	require.NoError(t, err)
	reconnectOptions := *replicaOptions
	reconnectOptions.MaxConnAge = time.Nanosecond // Force a new socket on the next command.
	reconnectOptions.MaxRetries = -1
	var useWrongEndpoint atomic.Bool
	reconnectOptions.Dialer = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if useWrongEndpoint.Load() {
			addr = unrelatedOptions.Addr
		}
		return (&net.Dialer{Timeout: time.Second}).DialContext(ctx, network, addr)
	}
	guard := &redisReadReplica{primary: primary, options: &reconnectOptions}
	t.Cleanup(guard.close)
	guardedClient := guard.poolForPrimaryID(identity["master_replid"])
	_, err = guardedClient.Time(ctx).Result()
	require.NoError(t, err)
	wrongBefore, err := unrelated.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	useWrongEndpoint.Store(true)
	_, err = guardedClient.Time(ctx).Result()
	require.ErrorContains(t, err, "identity verification failed")
	wrongAfter, err := unrelated.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	assert.Equal(t, commandCalls(t, wrongBefore, "time"), commandCalls(t, wrongAfter, "time"), "unverified server cannot receive observation commands")

	// A changed writer replication ID cannot reuse sockets validated against
	// the old writer, even if they still point to the same DNS address.
	otherIdentity, err := replicationInfo(ctx, unrelated)
	require.NoError(t, err)
	useWrongEndpoint.Store(false)
	newClient := guard.poolForPrimaryID(otherIdentity["master_replid"])
	_, err = guardedClient.Time(ctx).Result()
	require.Error(t, err, "old pool was retired")
	_, err = newClient.Time(ctx).Result()
	require.ErrorContains(t, err, "identity verification failed")

	// A failed live replica connection falls back to the real primary, with
	// the primary's original command behavior and no writes from the helper.
	require.NoError(t, redisObservationReplica.Load().usableClient().Close())
	counts, err = RedisObservationWindowCounts(ctx, []string{key}, time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []int64{1}, counts)
	pFallback, err := primary.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	assert.Equal(t, commandCalls(t, pAfter, "zcount")+1, commandCalls(t, pFallback, "zcount"))

	// If the configured endpoint is writable it is never accepted as a replica.
	t.Setenv("REDIS_READ_REPLICA_CONN_STRING", primaryURL)
	require.NoError(t, initRedisReadReplica(primary))
	require.Nil(t, redisObservationReplica.Load().usableClient())
	counts, err = RedisObservationWindowCounts(ctx, []string{key}, time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []int64{1}, counts, "use primary on role/identity failure")
	t.Setenv("REDIS_READ_REPLICA_ENABLED", "false")
	require.NoError(t, initRedisReadReplica(primary))
	pDisabledBefore, err := primary.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	counts, err = RedisObservationWindowCounts(ctx, []string{key}, time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []int64{1}, counts)
	pDisabledAfter, err := primary.Info(ctx, "commandstats").Result()
	require.NoError(t, err)
	assert.Equal(t, commandCalls(t, pDisabledBefore, "zcount")+1, commandCalls(t, pDisabledAfter, "zcount"))
}

func commandCalls(t *testing.T, stats, command string) int64 {
	t.Helper()
	for _, line := range strings.Split(stats, "\n") {
		values, ok := strings.CutPrefix(strings.TrimSpace(line), "cmdstat_"+command+":calls=")
		if !ok {
			continue
		}
		rawCount, _, _ := strings.Cut(values, ",")
		count, err := strconv.ParseInt(rawCount, 10, 64)
		require.NoError(t, err)
		return count
	}
	return 0
}
