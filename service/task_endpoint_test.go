package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTaskEndpointSnapshotOnlyPinsMultiURLSubmissions(t *testing.T) {
	for _, multiURL := range []bool{false, true} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
		common.SetContextKey(c, constant.ContextKeyChannelMultiURL, multiURL)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, "https://selected.example")
		snapshot := TaskExecutionSnapshotFromContext(c)
		require.NotNil(t, snapshot)
		assert.Equal(t, "/v1/videos", snapshot.RequestPath)
		if multiURL {
			assert.Equal(t, "https://selected.example", snapshot.BaseURL)
		} else {
			assert.Empty(t, snapshot.BaseURL)
		}
	}
}

type endpointPollingAdaptor struct {
	batchPollingAdaptor
	initialized string
	queried     map[string][]string
}

func (a *endpointPollingAdaptor) Init(info *relaycommon.RelayInfo) {
	a.initialized = info.ChannelBaseUrl
}

func (a *endpointPollingAdaptor) FetchTask(baseURL, key string, task *model.Task, proxy string) (*http.Response, error) {
	a.queried[baseURL] = append(a.queried[baseURL], task.GetUpstreamTaskID())
	return a.taskPollingFetchAdaptor.FetchTask(baseURL, key, task, proxy)
}

func (a *endpointPollingAdaptor) FetchBatchTasks(baseURL, key string, tasks []*model.Task, proxy string) (*http.Response, error) {
	for _, task := range tasks {
		a.queried[baseURL] = append(a.queried[baseURL], task.GetUpstreamTaskID())
	}
	return a.batchPollingAdaptor.FetchBatchTasks(baseURL, key, tasks, proxy)
}

func TestTaskPollingKeepsSubmissionEndpoint(t *testing.T) {
	truncate(t)
	const channelID = 920103
	seedTaskPollingChannel(t, channelID, true)
	channel, err := model.CacheGetChannel(channelID)
	require.NoError(t, err)
	tasks := make(map[string]*model.Task)
	ids := make([]string, 0, 3)
	for i, entry := range []struct{ taskID, endpoint string }{
		{"a-1", "https://accepted-a.example"},
		{"b-1", "https://accepted-b.example"},
		{"a-2", "https://accepted-a.example"},
	} {
		task := seedPollingTask(t, channelID, "task_"+entry.taskID, entry.taskID)
		task.PrivateData.Execution = &model.TaskExecutionSnapshot{BaseURL: entry.endpoint}
		require.NoError(t, model.DB.Model(task).Update("private_data", task.PrivateData).Error)
		tasks[task.GetUpstreamTaskID()] = task
		ids = append(ids, task.GetUpstreamTaskID())
		if i == 0 {
			adaptor := &endpointPollingAdaptor{queried: make(map[string][]string)}
			require.NoError(t, updateVideoSingleTask(context.Background(), adaptor, channel, task.GetUpstreamTaskID(), tasks))
			assert.Equal(t, entry.endpoint, adaptor.initialized)
			assert.Equal(t, []string{entry.taskID}, adaptor.queried[entry.endpoint])
		}
	}

	adaptor := &endpointPollingAdaptor{queried: make(map[string][]string)}
	require.NoError(t, UpdateBatchTasks(context.Background(), adaptor, map[int][]string{channelID: ids}, tasks))
	assert.Equal(t, 2, adaptor.batchCalls, "different submission endpoints must never share a batch query")
	assert.Equal(t, []string{"a-1", "a-2"}, adaptor.queried["https://accepted-a.example"])
	assert.Equal(t, []string{"b-1"}, adaptor.queried["https://accepted-b.example"])
}
