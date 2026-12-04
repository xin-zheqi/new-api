package common

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-redis/redis/v8"
)

const (
	redisReplicaReadTimeout = 300 * time.Millisecond
	redisReplicaCheckPeriod = 30 * time.Second
	redisReplicaRetryPeriod = 15 * time.Second
)

// The optional replica is deliberately separate from RDB. Only explicit
// observation helpers may use this connection; authentication, quota, rate
// limiting, caches and every mutation continue to use the primary client.
var redisObservationReplica atomic.Pointer[redisReadReplica]

type redisReadReplica struct {
	primary *redis.Client
	options *redis.Options

	mu         sync.Mutex
	client     *redis.Client
	primaryID  string
	validUntil time.Time
	retryAfter time.Time
	checking   bool
	checked    bool
	healthy    bool
	closed     bool
	failures   uint64
}

func initRedisReadReplica(primary *redis.Client) error {
	if old := redisObservationReplica.Swap(nil); old != nil {
		old.close()
	}
	if !GetEnvOrDefaultBool("REDIS_READ_REPLICA_ENABLED", false) {
		return nil
	}
	if primary == nil {
		return errors.New("REDIS_READ_REPLICA_ENABLED requires REDIS_CONN_STRING")
	}
	raw := strings.TrimSpace(os.Getenv("REDIS_READ_REPLICA_CONN_STRING"))
	if raw == "" {
		return errors.New("REDIS_READ_REPLICA_ENABLED requires REDIS_READ_REPLICA_CONN_STRING")
	}
	opt, err := redis.ParseURL(raw)
	if err != nil {
		// Do not log connection strings or parser errors containing credentials.
		return errors.New("invalid REDIS_READ_REPLICA_CONN_STRING")
	}
	if opt.DB != primary.Options().DB {
		return errors.New("REDIS_READ_REPLICA_CONN_STRING must select the primary's Redis database")
	}
	// No retries on the optional replica: failed observation queries should
	// move to the primary promptly, without tying up the normal Redis pool.
	opt.MaxRetries = -1
	opt.PoolSize = 5
	opt.DialTimeout = redisReplicaReadTimeout
	opt.ReadTimeout = redisReplicaReadTimeout
	opt.WriteTimeout = redisReplicaReadTimeout
	opt.PoolTimeout = redisReplicaReadTimeout
	r := &redisReadReplica{primary: primary, options: opt}
	r.check()
	redisObservationReplica.Store(r)
	return nil
}

type redisReplicationInfoReader interface {
	Info(context.Context, ...string) *redis.StringCmd
}

func replicationInfo(ctx context.Context, client redisReplicationInfoReader) (map[string]string, error) {
	raw, err := client.Info(ctx, "replication").Result()
	if err != nil {
		return nil, err
	}
	info := make(map[string]string)
	for _, line := range strings.Split(raw, "\n") {
		key, value, found := strings.Cut(strings.TrimSpace(line), ":")
		if found {
			info[key] = value
		}
	}
	return info, nil
}

func isRedisReplicaOf(info map[string]string, primaryID string) bool {
	return primaryID != "" &&
		info["role"] == "slave" &&
		info["slave_read_only"] == "1" &&
		info["master_link_status"] == "up" &&
		info["master_sync_in_progress"] == "0" &&
		info["master_replid"] == primaryID
}

// Every new physical connection verifies its own endpoint before it can
// perform an observation. DNS/load-balancer changes cannot send reads to an
// unrelated server between topology checks. If the writer's replication ID
// changes, discard the old validated pool before accepting the new identity.
func (r *redisReadReplica) poolForPrimaryID(primaryID string) *redis.Client {
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return nil
	}
	if r.client != nil && r.primaryID == primaryID {
		client := r.client
		r.mu.Unlock()
		return client
	}
	options := *r.options
	options.OnConnect = func(ctx context.Context, conn *redis.Conn) error {
		info, err := replicationInfo(ctx, conn)
		if err != nil || !isRedisReplicaOf(info, primaryID) {
			return errors.New("Redis read replica connection identity verification failed")
		}
		return nil
	}
	previous := r.client
	client := redis.NewClient(&options)
	r.client, r.primaryID = client, primaryID
	r.mu.Unlock()
	if previous != nil {
		_ = previous.Close()
	}
	return client
}

func (r *redisReadReplica) close() {
	r.mu.Lock()
	r.closed = true
	client := r.client
	r.client = nil
	r.mu.Unlock()
	if client != nil {
		_ = client.Close()
	}
}

func (r *redisReadReplica) check() {
	r.mu.Lock()
	failures := r.failures
	r.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	// Compare replication IDs instead of addresses, because the replica and
	// the application may access the same primary through different DNS names.
	p, err := replicationInfo(ctx, r.primary)
	var healthy bool
	if err == nil && p["role"] == "master" && p["master_replid"] != "" {
		if client := r.poolForPrimaryID(p["master_replid"]); client != nil {
			info, err := replicationInfo(ctx, client)
			healthy = err == nil && isRedisReplicaOf(info, p["master_replid"])
		}
	}
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return
	}
	r.checking = false
	if healthy && r.failures != failures {
		// A read failed during this probe; keep the failure cooldown.
		r.mu.Unlock()
		return
	}
	now := time.Now()
	if healthy {
		r.validUntil = now.Add(redisReplicaCheckPeriod)
		r.retryAfter = r.validUntil
	} else {
		r.validUntil = time.Time{}
		r.retryAfter = now.Add(redisReplicaRetryPeriod)
	}
	changed := !r.checked || r.healthy != healthy
	r.checked, r.healthy = true, healthy
	r.mu.Unlock()
	if changed {
		if healthy {
			SysLog("Redis read replica is available for observations")
		} else {
			SysError("Redis read replica unavailable or not replicating the configured primary; observations use primary")
		}
	}
}

// A stale topology check triggers one asynchronous recheck. No request needs
// to wait for validation or for a down replica once it has been detected.
func (r *redisReadReplica) usableClient() *redis.Client {
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return nil
	}
	if now.Before(r.validUntil) {
		return r.client
	}
	if !r.checking && !now.Before(r.retryAfter) {
		r.checking = true
		go r.check()
	}
	return nil
}

func (r *redisReadReplica) markFailed(client *redis.Client) {
	r.mu.Lock()
	if r.closed || r.client != client {
		r.mu.Unlock()
		return
	}
	r.failures++
	wasAvailable := r.healthy
	r.healthy = false
	r.validUntil = time.Time{}
	r.retryAfter = time.Now().Add(redisReplicaRetryPeriod)
	r.mu.Unlock()
	if wasAvailable {
		SysError("Redis read replica query failed; observations use primary")
	}
}

// RedisObservationWindowCounts counts members in rolling time windows. Its
// result is for eventual-consistency UI display only, never admission control
// or a subsequent write. No replica client or writable interface is exposed.
func RedisObservationWindowCounts(ctx context.Context, keys []string, window time.Duration) ([]int64, error) {
	if len(keys) == 0 {
		return []int64{}, nil
	}
	if !RedisEnabled || RDB == nil {
		return nil, errors.New("Redis is not configured")
	}
	if r := redisObservationReplica.Load(); r != nil && r.primary == RDB {
		if client := r.usableClient(); client != nil {
			readCtx, cancel := context.WithTimeout(ctx, redisReplicaReadTimeout)
			counts, err := redisWindowCounts(readCtx, client, keys, window)
			cancel()
			if err == nil {
				return counts, nil
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			r.markFailed(client)
		}
	}
	return redisWindowCounts(ctx, RDB, keys, window)
}

func redisWindowCounts(ctx context.Context, client *redis.Client, keys []string, window time.Duration) ([]int64, error) {
	now, err := client.Time(ctx).Result()
	if err != nil {
		return nil, fmt.Errorf("read Redis window time: %w", err)
	}
	min := "(" + strconv.FormatInt(now.Add(-window).UnixMilli(), 10)
	commands := make([]*redis.IntCmd, len(keys))
	_, err = client.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		for i, key := range keys {
			commands[i] = pipe.ZCount(ctx, key, min, "+inf")
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("read Redis window counts: %w", err)
	}
	counts := make([]int64, len(commands))
	for i, cmd := range commands {
		counts[i] = cmd.Val()
	}
	return counts, nil
}
