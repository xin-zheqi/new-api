package service

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/go-redis/redis/v8"
)

// ChannelRPMState is an observation of the active window, never a persisted
// channel status. Reading it cannot prevent a later request from being routed.
type ChannelRPMState struct {
	Limited bool
}

// GetChannelRPMStates reads only configured channels with one Redis pipeline.
// ZCOUNT ignores expired window members even when no new admission pruned them.
func GetChannelRPMStates(ctx context.Context, channels []*model.Channel) (map[int]ChannelRPMState, error) {
	limits := make(map[int]int)
	for _, channel := range channels {
		if channel != nil && channel.Status == common.ChannelStatusEnabled {
			if limit := channel.GetOtherSettings().RPMLimit; limit > 0 {
				limits[channel.Id] = limit
			}
		}
	}
	states := make(map[int]ChannelRPMState, len(limits))
	if len(limits) == 0 {
		return states, nil
	}
	if common.RDB == nil || !common.RedisEnabled {
		return nil, errors.New("channel RPM status unavailable: redis is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	now, err := common.RDB.Time(ctx).Result()
	if err != nil {
		return nil, fmt.Errorf("read channel RPM time: %w", err)
	}
	commands := make(map[int]*redis.IntCmd, len(limits))
	_, err = common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		min := "(" + strconv.FormatInt(now.Add(-channelRPMWindow).UnixMilli(), 10)
		for id := range limits {
			commands[id] = pipe.ZCount(ctx, channelRPMKey(id), min, "+inf")
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("read channel RPM counts: %w", err)
	}
	for id, cmd := range commands {
		states[id] = ChannelRPMState{Limited: cmd.Val() >= int64(limits[id])}
	}
	return states, nil
}

// ResetChannelRPM deliberately resets the shared window on an administrator
// enable action. New in-flight admissions may enter immediately after DEL.
func ResetChannelRPM(ctx context.Context, channelIDs ...int) error {
	if len(channelIDs) == 0 {
		return nil
	}
	if common.RDB == nil || !common.RedisEnabled {
		return errors.New("channel RPM reset unavailable: redis is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	_, err := common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		for _, id := range channelIDs {
			pipe.Del(ctx, channelRPMKey(id))
		}
		return nil
	})
	return err
}
