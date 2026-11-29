package model

import (
	"context"
	"crypto/rand"
	"errors"
	"math/big"
	"os"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func useUserCacheMiniRedis(t *testing.T) *miniredis.Miniredis {
	t.Helper()
	server := miniredis.RunT(t)
	oldRedisEnabled := common.RedisEnabled
	oldRDB := common.RDB
	oldSyncFrequency := common.SyncFrequency
	common.RedisEnabled = true
	common.SyncFrequency = 2
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RedisEnabled = oldRedisEnabled
		common.RDB = oldRDB
		common.SyncFrequency = oldSyncFrequency
	})
	return server
}

func TestUserAuthFenceRollbackExpiresAndRecovers(t *testing.T) {
	truncateTables(t)
	server := useUserCacheMiniRedis(t)

	user := User{
		Username:    "auth-fence-rollback",
		Password:    "password",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	tx := DB.Begin()
	require.NoError(t, tx.Error)
	next, err := IncrementUserAuthVersionWithTx(tx, user.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 2, next)

	_, err = cacheGetUserBase(user.Id)
	assert.ErrorIs(t, err, ErrUserAuthCachePending)
	cacheTTL, err := common.RDB.TTL(t.Context(), getUserCacheKey(user.Id)).Result()
	require.NoError(t, err)
	fenceTTL, err := common.RDB.TTL(t.Context(), getUserAuthFenceKey(user.Id)).Result()
	require.NoError(t, err)
	assert.Greater(t, fenceTTL, cacheTTL)
	require.NoError(t, tx.Rollback().Error)

	server.FastForward(time.Duration(userAuthFenceTTLSeconds()+1) * time.Second)
	assert.False(t, server.Exists(getUserAuthFenceKey(user.Id)))
	committed, err := common.RDB.Get(t.Context(), getUserAuthVersionKey(user.Id)).Result()
	require.NoError(t, err)
	assert.Equal(t, "1", committed)

	cached, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 1, cached.AuthVersion)
}

func TestPendingUserAuthFenceRejectsStaleCacheWrite(t *testing.T) {
	server := useUserCacheMiniRedis(t)
	const userID = 4201
	require.NoError(t, SetUserAuthVersionFence(userID, 2))

	err := writeUserCache(&UserBase{
		Id: userID, Group: "default", Username: "stale", AuthVersion: 1,
	}, true)

	assert.ErrorIs(t, err, ErrUserAuthCachePending)
	assert.False(t, server.Exists(getUserCacheKey(userID)))
}

func TestUserCachePipelineReturnsCompleteSanitizedUser(t *testing.T) {
	useUserCacheMiniRedis(t)
	const userID = 4203
	require.NoError(t, writeUserCache(&UserBase{
		Id: userID, Group: "pro", Email: "cache@example.test", Quota: 73,
		Status: common.UserStatusEnabled, Role: common.RoleCommonUser, Username: "cached-user",
		Setting: "{\"language\":\"en\",\"webhook_url\":\"https://secret.example.test/hook\"}", AuthVersion: 4,
	}, true))

	cached, err := cacheGetUserBase(userID)
	require.NoError(t, err)
	assert.Equal(t, userID, cached.Id)
	assert.Equal(t, "pro", cached.Group)
	assert.Equal(t, "cache@example.test", cached.Email)
	assert.Equal(t, 73, cached.Quota)
	assert.Equal(t, common.UserStatusEnabled, cached.Status)
	assert.Equal(t, common.RoleCommonUser, cached.Role)
	assert.Equal(t, "cached-user", cached.Username)
	assert.EqualValues(t, 4, cached.AuthVersion)
	assert.Equal(t, "en", cached.GetSetting().Language)
	assert.NotContains(t, cached.Setting, "secret.example.test")
}

func TestUserCachePipelineFallsBackToDatabase(t *testing.T) {
	for _, state := range []string{"missing", "malformed_hash", "wrong_type", "stale_schema", "command_error", "closed_client"} {
		t.Run(state, func(t *testing.T) {
			truncateTables(t)
			server := useUserCacheMiniRedis(t)
			user := User{
				Username: "pipeline-fallback-" + state, Password: "unused-password-hash",
				Role: common.RoleCommonUser, Status: common.UserStatusDisabled,
				Group: "database-group", Quota: 57, AuthVersion: 3,
			}
			require.NoError(t, DB.Create(&user).Error)
			if state != "missing" {
				require.NoError(t, populateUserCache(user))
			}
			switch state {
			case "malformed_hash":
				server.HSet(getUserCacheKey(user.Id), "Id", "invalid-user-id")
			case "wrong_type":
				server.Del(getUserCacheKey(user.Id))
				server.Set(getUserCacheKey(user.Id), "not-a-hash")
			case "stale_schema":
				server.HSet(getUserCacheKey(user.Id), "CacheSchema", "0")
			case "command_error":
				server.SetError("ERR local Redis fixture unavailable")
			case "closed_client":
				require.NoError(t, common.RDB.Close())
			}

			cached, err := GetUserCache(user.Id)
			require.NoError(t, err)
			require.NotNil(t, cached)
			assert.Equal(t, user.Id, cached.Id)
			assert.Equal(t, user.Username, cached.Username)
			assert.Equal(t, user.Group, cached.Group)
			assert.Equal(t, user.Quota, cached.Quota)
			assert.Equal(t, common.UserStatusDisabled, cached.Status)
			assert.Equal(t, user.AuthVersion, cached.AuthVersion)
		})
	}
}

func TestUserCachePipelineRejectsNewerAndMalformedAuthFences(t *testing.T) {
	server := useUserCacheMiniRedis(t)
	const userID = 4204
	require.NoError(t, writeUserCache(&UserBase{
		Id: userID, Group: "default", AuthVersion: 1,
	}, true))
	require.NoError(t, SetUserAuthVersionFence(userID, 2))

	_, err := cacheGetUserBase(userID)
	assert.ErrorIs(t, err, ErrUserAuthCachePending)

	server.Set(getUserAuthFenceKey(userID), "invalid-version")
	_, err = cacheGetUserBase(userID)
	assert.Error(t, err)
}

func TestUserCachePipelineWithRealRedis(t *testing.T) {
	addr := os.Getenv("TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("TEST_REDIS_ADDR not configured")
	}
	if strconv.IntSize < 64 {
		t.Skip("isolated high-range test user IDs require 64-bit integers")
	}
	client := redis.NewClient(&redis.Options{Addr: addr, MaxRetries: -1})
	oldEnabled, oldRDB := common.RedisEnabled, common.RDB
	common.RedisEnabled, common.RDB = true, client
	t.Cleanup(func() {
		assert.NoError(t, client.Close())
		common.RedisEnabled, common.RDB = oldEnabled, oldRDB
	})
	require.NoError(t, client.Ping(t.Context()).Err())
	// Avoid ordinary application IDs and never delete keys that existed
	// before this test, even if a shared Redis address was supplied by mistake.
	randomID, err := rand.Int(rand.Reader, big.NewInt(1<<52))
	require.NoError(t, err)
	userID := int(randomID.Int64() | 1<<52)
	keys := []string{getUserCacheKey(userID), getUserAuthFenceKey(userID), getUserAuthVersionKey(userID)}
	existing, err := client.Exists(t.Context(), keys...).Result()
	require.NoError(t, err)
	require.Zero(t, existing, "refusing to touch existing Redis keys")
	t.Cleanup(func() {
		assert.NoError(t, client.Del(context.Background(), keys...).Err())
	})
	user := &UserBase{
		Id: userID, Group: "pro", Username: "real-redis-user", Email: "cache@example.test",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 73, AuthVersion: 4,
	}
	require.NoError(t, writeUserCache(user, true))
	cached, err := cacheGetUserBase(userID)
	require.NoError(t, err)
	assert.Equal(t, user, cached)

	require.NoError(t, SetUserAuthVersionFence(userID, 5))
	_, err = cacheGetUserBase(userID)
	assert.ErrorIs(t, err, ErrUserAuthCachePending)
	require.NoError(t, publishCommittedUserAuthVersion(userID, 5))
	_, err = cacheGetUserBase(userID)
	assert.ErrorIs(t, err, ErrUserAuthCachePending)
	assert.ErrorIs(t, writeUserCache(user, true), ErrUserAuthCachePending)

	user.AuthVersion = 5
	user.Status = common.UserStatusDisabled
	require.NoError(t, writeUserCache(user, true))
	cached, err = cacheGetUserBase(userID)
	require.NoError(t, err)
	assert.Equal(t, user, cached)
}

func TestUserAuthFieldUpdateRejectsVersionMismatch(t *testing.T) {
	useUserCacheMiniRedis(t)
	const userID = 4202
	require.NoError(t, writeUserCache(&UserBase{
		Id: userID, Group: "current", Username: "cached", AuthVersion: 3,
	}, true))

	err := updateUserCacheFieldAtVersion(userID, "Group", "stale", 2)

	assert.ErrorIs(t, err, ErrUserAuthCachePending)
	group, err := common.RDB.HGet(t.Context(), getUserCacheKey(userID), "Group").Result()
	require.NoError(t, err)
	assert.Equal(t, "current", group)
}

func TestRefreshUserGroupCacheRepairsDelayedSameVersionWrite(t *testing.T) {
	truncateTables(t)
	useUserCacheMiniRedis(t)

	user := User{
		Username:    "delayed-group-refresh",
		Password:    "password",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))

	firstSnapshotRead := make(chan struct{})
	releaseDelayedRefresh := make(chan struct{})
	var intercepted atomic.Bool
	const callbackName = "test:block_delayed_group_refresh"
	require.NoError(t, DB.Callback().Query().After("gorm:query").Register(callbackName, func(*gorm.DB) {
		if intercepted.CompareAndSwap(false, true) {
			close(firstSnapshotRead)
			<-releaseDelayedRefresh
		}
	}))
	t.Cleanup(func() {
		_ = DB.Callback().Query().Remove(callbackName)
	})

	delayedResult := make(chan error, 1)
	go func() {
		delayedResult <- RefreshUserGroupCache(user.Id)
	}()
	<-firstSnapshotRead

	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("group", "pro").Error)
	require.NoError(t, RefreshUserGroupCache(user.Id))
	cached, err := cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, "pro", cached.Group)
	assert.EqualValues(t, 1, cached.AuthVersion)

	close(releaseDelayedRefresh)
	require.NoError(t, <-delayedResult)
	cached, err = cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, "pro", cached.Group)
	assert.EqualValues(t, 1, cached.AuthVersion)
}

func TestCommittedUserAuthVersionPermanentlyRejectsDelayedCacheFill(t *testing.T) {
	truncateTables(t)
	server := useUserCacheMiniRedis(t)

	user := User{
		Username:    "auth-fence-commit",
		Password:    "password",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, populateUserCache(user))
	stale := *user.ToBaseUser()

	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		_, err := IncrementUserAuthVersionWithTx(tx, user.Id)
		return err
	}))
	require.NoError(t, PublishUserAuthCache(user.Id))
	assert.False(t, server.Exists(getUserAuthFenceKey(user.Id)))
	committed, err := common.RDB.Get(t.Context(), getUserAuthVersionKey(user.Id)).Result()
	require.NoError(t, err)
	assert.Equal(t, "2", committed)

	server.FastForward(time.Duration(userAuthFenceTTLSeconds()+1) * time.Second)
	require.NoError(t, common.RedisDelKey(getUserCacheKey(user.Id)))
	err = writeUserCache(&stale, true)
	assert.True(t, errors.Is(err, ErrUserAuthCachePending))
	committed, err = common.RDB.Get(t.Context(), getUserAuthVersionKey(user.Id)).Result()
	require.NoError(t, err)
	assert.Equal(t, "2", committed)
}

func TestUserAuthVersionFenceAndCommittedFloorAreMonotonic(t *testing.T) {
	truncateTables(t)
	server := useUserCacheMiniRedis(t)

	const userID = 4101
	require.NoError(t, SetUserAuthVersionFence(userID, 5))
	require.NoError(t, SetUserAuthVersionFence(userID, 3))
	pending, err := common.RDB.Get(t.Context(), getUserAuthFenceKey(userID)).Result()
	require.NoError(t, err)
	assert.Equal(t, "5", pending)
	floor, err := getUserAuthVersionFloor(userID)
	require.NoError(t, err)
	assert.EqualValues(t, 5, floor)

	// Committing an older transaction must neither clear a newer pending fence
	// nor lower the effective deny floor.
	require.NoError(t, publishCommittedUserAuthVersion(userID, 3))
	pending, err = common.RDB.Get(t.Context(), getUserAuthFenceKey(userID)).Result()
	require.NoError(t, err)
	assert.Equal(t, "5", pending)
	floor, err = getUserAuthVersionFloor(userID)
	require.NoError(t, err)
	assert.EqualValues(t, 5, floor)

	require.NoError(t, publishCommittedUserAuthVersion(userID, 5))
	assert.False(t, server.Exists(getUserAuthFenceKey(userID)))
	committed, err := common.RDB.Get(t.Context(), getUserAuthVersionKey(userID)).Result()
	require.NoError(t, err)
	assert.Equal(t, "5", committed)

	require.NoError(t, publishCommittedUserAuthVersion(userID, 4))
	committed, err = common.RDB.Get(t.Context(), getUserAuthVersionKey(userID)).Result()
	require.NoError(t, err)
	assert.Equal(t, "5", committed)
}
