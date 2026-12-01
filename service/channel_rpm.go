package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/go-redis/redis/v8"
)

const (
	// MaxChannelRPM bounds both Redis memory use and the amount of work a
	// single channel can request from the shared limiter. Zero disables it.
	MaxChannelRPM          = dto.MaxChannelRPMLimit
	channelRPMWindow       = 60 * time.Second
	channelRPMKeyTTL       = 65 * time.Second
	channelRPMNamespaceEnv = "CHANNEL_RPM_NAMESPACE"
)

var channelRPMScript = redis.NewScript(`
local key = KEYS[1]
local nowReply = redis.call('TIME')
local now = tonumber(nowReply[1]) * 1000 + math.floor(tonumber(nowReply[2]) / 1000)
local windowStart = now - tonumber(ARGV[1])
local member = ARGV[2]
local limit = tonumber(ARGV[3])

redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
-- go-redis can replay a script after a lost reply. The admission token is
-- generated once per upstream attempt, so a replay must not consume again.
if redis.call('ZSCORE', key, member) then
  return 1
end
if redis.call('ZCARD', key) >= limit then
  return 0
end
redis.call('ZADD', key, now, member)
redis.call('EXPIRE', key, tonumber(ARGV[4]))
return 1
`)

// AcquireChannelRPM records one actual upstream attempt for channelID. A
// positive limit is shared by every application node using the same Redis
// database and namespace. The caller should only invoke it immediately before
// sending the upstream request; rejected local attempts are not channel errors.
// A nil return means the attempt is admitted.
func AcquireChannelRPM(ctx context.Context, channelID, limit int) *types.NewAPIError {
	if limit == 0 {
		return nil
	}
	if limit < 0 || limit > MaxChannelRPM {
		return channelRPMConfigError(limit)
	}
	if common.RDB == nil || !common.RedisEnabled {
		return channelRPMUnavailable(errors.New("redis is not configured"))
	}
	if ctx == nil {
		ctx = context.Background()
	}

	member := common.GetUUID()
	result, err := channelRPMScript.Run(ctx, common.RDB, []string{channelRPMKey(channelID)},
		channelRPMWindow.Milliseconds(), member, limit, int(channelRPMKeyTTL/time.Second)).Int()
	if err != nil {
		return channelRPMUnavailable(err)
	}
	if result == 0 {
		return channelRPMExceeded(channelID, limit)
	}
	return nil
}

func channelRPMKey(channelID int) string {
	namespace := strings.TrimSpace(os.Getenv(channelRPMNamespaceEnv))
	if namespace == "" {
		namespace = "default"
	}
	digest := sha256.Sum256([]byte(namespace))
	return "newapi:channel-rpm:v1:" + hex.EncodeToString(digest[:8]) + ":" + strconv.Itoa(channelID)
}

func channelRPMExceeded(channelID, limit int) *types.NewAPIError {
	return types.NewErrorWithStatusCode(
		fmt.Errorf("channel %d reached its rolling RPM limit of %d", channelID, limit),
		types.ErrorCodeChannelRPMExceeded, http.StatusTooManyRequests,
		types.ErrOptionWithNoRecordErrorLog(),
	)
}

func channelRPMUnavailable(err error) *types.NewAPIError {
	return types.NewErrorWithStatusCode(
		fmt.Errorf("channel RPM limiter unavailable: %w", err),
		types.ErrorCodeChannelRPMUnavailable, http.StatusServiceUnavailable,
		types.ErrOptionWithNoRecordErrorLog(),
	)
}

func channelRPMConfigError(limit int) *types.NewAPIError {
	return types.NewErrorWithStatusCode(
		fmt.Errorf("channel RPM must be between 0 and %d, got %d", MaxChannelRPM, limit),
		types.ErrorCodeInvalidRequest, http.StatusBadRequest,
		types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog(),
	)
}

func IsChannelRPMExceeded(err *types.NewAPIError) bool {
	return err != nil && err.GetErrorCode() == types.ErrorCodeChannelRPMExceeded
}

func IsChannelRPMUnavailable(err *types.NewAPIError) bool {
	return err != nil && err.GetErrorCode() == types.ErrorCodeChannelRPMUnavailable
}
