package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/go-redis/redis/v8"
)

const channelURLNodeTTL = 3 * time.Minute

type channelURLRefreshCommand struct {
	ChannelID   int    `json:"channel_id"`
	Fingerprint string `json:"fingerprint"`
	URL         string `json:"url"`
	Token       string `json:"token"`
}

// Redis is a short-lived observation/command bus only. Selection, round robin
// and probes keep working locally when Redis is disabled or unavailable.
func channelURLRedisPrefix() string {
	namespace := strings.TrimSpace(os.Getenv(channelRPMNamespaceEnv))
	if namespace == "" {
		namespace = "default"
	}
	digest := sha256.Sum256([]byte(namespace))
	return "newapi:channel-urls:" + hex.EncodeToString(digest[:8]) + ":"
}

func channelURLNodeKey(node string) string {
	digest := sha256.Sum256([]byte(node))
	return channelURLRedisPrefix() + hex.EncodeToString(digest[:12])
}

func channelURLSnapshotKey(node string, state *channelURLState) string {
	return channelURLNodeKey(node) + ":" + strconv.Itoa(state.id) + ":" + state.fingerprint
}

func publishChannelURLStates(ctx context.Context, states []*channelURLState) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	node := common.GetNodeIdentity().Name
	now := time.Now()
	// Keep pipeline and serialization work bounded even with many channels.
	for offset := 0; offset < len(states); offset += 100 {
		end := min(offset+100, len(states))
		_, err := common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
			for _, state := range states[offset:end] {
				encoded, err := common.Marshal(state.snapshot())
				if err != nil {
					return err
				}
				pipe.Set(ctx, channelURLSnapshotKey(node, state), encoded, channelURLNodeTTL)
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	_, err := common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		key := channelURLRedisPrefix() + "nodes"
		pipe.ZAdd(ctx, key, &redis.Z{Score: float64(now.Unix()), Member: node})
		pipe.ZRemRangeByScore(ctx, key, "-inf", strconv.FormatInt(now.Add(-channelURLNodeTTL).Unix(), 10))
		pipe.Expire(ctx, key, channelURLNodeTTL)
		return nil
	})
	return err
}

func readChannelURLStatus(ctx context.Context, state *channelURLState, node string) (*ChannelURLStatus, error) {
	local := common.GetNodeIdentity().Name
	if node == "" {
		node = local
	}
	nodes := []ChannelURLNode{{ID: local, Name: local, Current: true, Online: true}}
	if !common.RedisEnabled || common.RDB == nil {
		if node != local {
			return nil, errors.New("remote endpoint status requires Redis")
		}
		status := state.snapshot()
		status.Nodes = nodes
		return status, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	remoteNodes, err := common.RDB.ZRangeByScore(ctx, channelURLRedisPrefix()+"nodes", &redis.ZRangeBy{
		Min: strconv.FormatInt(time.Now().Add(-channelURLNodeTTL).Unix(), 10), Max: "+inf", Offset: 0, Count: 100,
	}).Result()
	if err != nil && node != local {
		return nil, errors.New("remote endpoint status is unavailable")
	}
	for _, remote := range remoteNodes {
		if remote != local {
			nodes = append(nodes, ChannelURLNode{ID: remote, Name: remote, Online: true})
		}
	}
	if node == local {
		status := state.snapshot()
		status.Nodes = nodes
		return status, nil
	}
	values, err := common.RDB.MGet(ctx, channelURLSnapshotKey(node, state), channelURLSnapshotKey(node, state)+":pending").Result()
	if err != nil {
		return nil, errors.New("node is offline or has not loaded this channel configuration")
	}
	encoded, ok := values[0].(string)
	if !ok {
		return nil, errors.New("node is offline or has not loaded this channel configuration")
	}
	var status ChannelURLStatus
	if err = common.UnmarshalJsonStr(encoded, &status); err != nil || status.Node != node {
		return nil, errors.New("remote endpoint status is invalid")
	}
	if token, ok := values[1].(string); ok && token != status.RefreshedToken {
		status.Pending = true
	}
	// A node may have published this observation before the channel was edited.
	// Never show its old strategy or an unconfirmed preferred entrance as current.
	if status.Strategy != state.strategy {
		status.Strategy, status.PreferredURL = state.strategy, ""
	}
	status.Nodes = nodes
	return &status, nil
}

func requestRemoteChannelURLProbe(ctx context.Context, state *channelURLState, address, node string) error {
	if !common.RedisEnabled || common.RDB == nil {
		return errors.New("remote endpoint refresh requires Redis")
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	// Require a matching, live config snapshot before writing a command. A
	// delayed command cannot probe removed URLs or another channel/deployment.
	if _, err := common.RDB.Get(ctx, channelURLSnapshotKey(node, state)).Result(); err != nil {
		return errors.New("node is offline or has not loaded this channel configuration")
	}
	token := common.GetUUID()
	command, err := common.Marshal(channelURLRefreshCommand{ChannelID: state.id, Fingerprint: state.fingerprint, URL: address, Token: token})
	if err != nil {
		return err
	}
	cooldownKey := channelURLSnapshotKey(node, state) + ":refresh"
	admitted, err := common.RDB.SetNX(ctx, cooldownKey, "1", channelURLManualCooldown).Result()
	if err != nil {
		return errors.New("remote endpoint refresh is unavailable")
	}
	if !admitted {
		return errors.New("endpoint refresh is already queued; wait a few seconds")
	}
	key := channelURLNodeKey(node) + ":commands"
	_, err = common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		pipe.HSet(ctx, key, strconv.Itoa(state.id), command)
		pipe.Expire(ctx, key, 15*time.Second)
		pipe.Set(ctx, channelURLSnapshotKey(node, state)+":pending", token, 30*time.Second)
		return nil
	})
	if err != nil {
		return errors.New("remote endpoint refresh is unavailable")
	}
	return nil
}

var consumeChannelURLCommands = redis.NewScript(`
local commands = redis.call('HVALS', KEYS[1])
redis.call('DEL', KEYS[1])
return commands
`)

func consumeRemoteChannelURLProbes(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	commands, err := consumeChannelURLCommands.Run(ctx, common.RDB,
		[]string{channelURLNodeKey(common.GetNodeIdentity().Name) + ":commands"}).StringSlice()
	if err != nil {
		return
	}
	for _, encoded := range commands {
		var command channelURLRefreshCommand
		if common.UnmarshalJsonStr(encoded, &command) != nil {
			continue
		}
		channelURLs.RLock()
		state := channelURLs.states[command.ChannelID]
		channelURLs.RUnlock()
		if state == nil || state.fingerprint != command.Fingerprint {
			continue
		}
		_ = queueChannelURLProbes(state, command.URL, true, command.Token)
	}
}

func NotifyChannelURLStrategyChange(id int) {
	if !common.RedisEnabled || common.RDB == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := common.RDB.Publish(ctx, channelURLRedisPrefix()+"strategy", id).Err(); err != nil {
		common.SysError("channel URL strategy notification unavailable; peers will use their periodic cache sync")
	}
}

func listenChannelURLStrategies(ctx context.Context) {
	sub := common.RDB.Subscribe(ctx, channelURLRedisPrefix()+"strategy")
	defer sub.Close()
	messages := sub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case message, ok := <-messages:
			if !ok {
				return
			}
			id, err := strconv.Atoi(message.Payload)
			if err == nil && id > 0 {
				if err := model.ReloadChannelURLStrategy(ctx, id); err != nil {
					common.SysError("channel URL strategy cache refresh failed; periodic cache sync will retry")
				}
			}
		}
	}
}
