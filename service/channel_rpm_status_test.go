package service

import (
	"context"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelRPMStatusExpiresWithoutAdmissionAndKeepsChannelEnabled(t *testing.T) {
	server := withChannelRPMRedis(t)
	ctx := context.Background()
	start := time.Unix(1_700_000_000, 0)
	server.SetTime(start)
	channel := &model.Channel{Id: 101, Status: common.ChannelStatusEnabled, OtherSettings: `{"rpm_limit":1}`}
	require.Nil(t, AcquireChannelRPM(ctx, channel.Id, 1))
	states, err := GetChannelRPMStates(ctx, []*model.Channel{nil, channel})
	require.NoError(t, err)
	assert.True(t, states[channel.Id].Limited)
	assert.Equal(t, common.ChannelStatusEnabled, channel.Status)

	// A list refresh must stop showing full exactly when the active window
	// expires, even though no request has pruned the physical ZSET yet.
	server.SetTime(start.Add(channelRPMWindow))
	states, err = GetChannelRPMStates(ctx, []*model.Channel{channel})
	require.NoError(t, err)
	assert.False(t, states[channel.Id].Limited)
	assert.True(t, server.Exists(channelRPMKey(channel.Id)))
	require.Nil(t, AcquireChannelRPM(ctx, channel.Id, 1))
	count, err := common.RDB.ZCard(ctx, channelRPMKey(channel.Id)).Result()
	require.NoError(t, err)
	assert.EqualValues(t, 1, count)
}

func TestChannelRPMStatusAndResetSkipUnlimitedChannelsWithoutRedis(t *testing.T) {
	previousClient, previousEnabled := common.RDB, common.RedisEnabled
	common.RDB, common.RedisEnabled = nil, false
	t.Cleanup(func() { common.RDB, common.RedisEnabled = previousClient, previousEnabled })
	states, err := GetChannelRPMStates(context.Background(), []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusManuallyDisabled, OtherSettings: `{"rpm_limit":1}`},
	})
	require.NoError(t, err)
	assert.Empty(t, states)
	assert.NoError(t, ResetChannelRPM(context.Background()))
	_, err = GetChannelRPMStates(context.Background(), []*model.Channel{
		{Id: 3, Status: common.ChannelStatusEnabled, OtherSettings: `{"rpm_limit":1}`},
	})
	assert.Error(t, err)
	assert.Error(t, ResetChannelRPM(context.Background(), 3))
}

func TestChannelRPMResetOnlyClearsSelectedChannel(t *testing.T) {
	server := withChannelRPMRedis(t)
	ctx := context.Background()
	for _, id := range []int{111, 112, 113} {
		require.Nil(t, AcquireChannelRPM(ctx, id, 1))
	}
	require.NoError(t, ResetChannelRPM(ctx, 111, 112))
	assert.False(t, server.Exists(channelRPMKey(111)))
	assert.False(t, server.Exists(channelRPMKey(112)))
	assert.True(t, server.Exists(channelRPMKey(113)))
	require.Nil(t, AcquireChannelRPM(ctx, 111, 1))
	assert.True(t, IsChannelRPMExceeded(AcquireChannelRPM(ctx, 113, 1)))
}
