package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTaskSubmissionPersistsEndpointUsedByAttempt(t *testing.T) {
	for _, inheritedSnapshot := range []bool{false, true} {
		t.Run(map[bool]string{false: "new multi URL task", true: "origin snapshot after channel becomes single URL"}[inheritedSnapshot], func(t *testing.T) {
			events := make([]string, 0)
			database := setupTaskSubmissionDatabase(t, true, &events)
			previousConsumeLog := common.LogConsumeEnabled
			common.LogConsumeEnabled = false
			t.Cleanup(func() { common.LogConsumeEnabled = previousConsumeLog })
			primary := "https://primary.example"
			channel := &model.Channel{Id: 920105, Type: constant.ChannelTypeOpenAI, BaseURL: &primary, Key: "test-key", Status: common.ChannelStatusEnabled}
			if !inheritedSnapshot {
				channel.SetSetting(kitdto.ChannelSettings{BaseURLs: []string{"https://second.example"}, BaseURLStrategy: kitdto.BaseURLStrategyRoundRobin})
			}
			c := taskSubmissionTestContext()
			require.Nil(t, middleware.SetupContextForSelectedChannel(c, channel, "model"))
			info := taskSubmissionRelayInfo(nil)
			info.LockedChannel = channel
			if inheritedSnapshot {
				info.OriginTaskBaseURL = "https://previously-accepted.example"
				info.OriginTaskMultiURL = true
			}
			var submittedURL string
			outcome, taskErr := executeTaskSubmissionWith(c, info, func(c *gin.Context, info *relaycommon.RelayInfo) (*relay.TaskSubmitResult, *dto.TaskError) {
				info.InitChannelMeta(c)
				submittedURL = info.ChannelBaseUrl
				return &relay.TaskSubmitResult{UpstreamTaskID: "provider-task", Platform: "openai"}, nil
			})
			require.Nil(t, taskErr)
			require.NotNil(t, outcome)
			var stored model.Task
			require.NoError(t, database.First(&stored, outcome.Task.ID).Error)
			require.NotNil(t, stored.PrivateData.Execution)
			assert.Equal(t, submittedURL, stored.PrivateData.Execution.BaseURL)
			assert.Equal(t, submittedURL, stored.ResolveBaseURL(channel))
			if inheritedSnapshot {
				assert.Equal(t, info.OriginTaskBaseURL, submittedURL)
			}
		})
	}
}
