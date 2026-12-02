package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTaskEndpointSnapshotSurvivesPrivateDataRoundTrip(t *testing.T) {
	privateData := TaskPrivateData{
		UpstreamTaskID: "provider-task",
		Execution: &TaskExecutionSnapshot{
			BaseURL:   "https://accepted.example",
			RequestID: "request-1",
		},
	}
	stored, err := privateData.Value()
	require.NoError(t, err)
	var loaded TaskPrivateData
	require.NoError(t, loaded.Scan(stored))
	assert.Equal(t, privateData, loaded)

	current := "https://new-channel-entry.example"
	channel := &Channel{Type: constant.ChannelTypeOpenAI, BaseURL: &current}
	task := &Task{PrivateData: loaded}
	assert.Equal(t, "https://accepted.example", task.ResolveBaseURL(channel))
	public, err := common.Marshal(task)
	require.NoError(t, err)
	assert.NotContains(t, string(public), "accepted.example", "private routing details must remain absent from public task payloads")
}

func TestTaskEndpointLegacyFallback(t *testing.T) {
	current := "https://current.example"
	channel := &Channel{Type: constant.ChannelTypeOpenAI, BaseURL: &current}
	task := &Task{PrivateData: TaskPrivateData{Execution: &TaskExecutionSnapshot{RequestID: "legacy-request"}}}
	assert.Equal(t, current, task.ResolveBaseURL(channel))
	channel.BaseURL = nil
	assert.Equal(t, constant.GetChannelBaseURL(channel.Type), task.ResolveBaseURL(channel))
	assert.Empty(t, task.ResolveBaseURL(nil))
}
