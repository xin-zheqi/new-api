package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelEndpointConfigurationValidation(t *testing.T) {
	for _, test := range []struct {
		name     string
		kind     int
		settings dto.ChannelSettings
		valid    bool
	}{
		{name: "valid", kind: constant.ChannelTypeOpenAI, settings: dto.ChannelSettings{BaseURLs: []string{"https://second.example"}}, valid: true},
		{name: "non HTTP", kind: constant.ChannelTypeOpenAI, settings: dto.ChannelSettings{BaseURLs: []string{"file:///secret"}}},
		{name: "duplicate primary", kind: constant.ChannelTypeOpenAI, settings: dto.ChannelSettings{BaseURLs: []string{"https://PRIMARY.example/"}}},
		{name: "unknown strategy", kind: constant.ChannelTypeOpenAI, settings: dto.ChannelSettings{BaseURLs: []string{"https://second.example"}, BaseURLStrategy: "unknown"}},
		{name: "unsupported SDK", kind: constant.ChannelTypeAws, settings: dto.ChannelSettings{BaseURLs: []string{"https://second.example"}}},
	} {
		t.Run(test.name, func(t *testing.T) {
			channel := model.Channel{Type: test.kind, BaseURL: common.GetPointer("https://primary.example"), Key: "fixture", Models: "test-model"}
			channel.SetSetting(test.settings)
			err := validateChannel(&channel, true)
			if test.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestChannelEndpointsRespectSensitiveConfigurationAndSavedURLs(t *testing.T) {
	setupTaskPluginBindChannelTest(t)
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		calls.Add(1)
		writer.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(upstream.Close)
	channel := model.Channel{Id: 981601, Type: constant.ChannelTypeOpenAI, Key: "never-expose-this-key", BaseURL: common.GetPointer(upstream.URL), Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{upstream.URL + "/alternative"}, BaseURLStrategy: dto.BaseURLStrategyRoundRobin})
	require.NoError(t, model.DB.Create(&channel).Error)
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		body := `{}`
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Params = gin.Params{{Key: "id", Value: "981601"}}
		c.Set("id", 2)
		c.Set("role", common.RoleAdminUser)
		c.Request = httptest.NewRequest(method, "/api/channel/981601/endpoints", strings.NewReader(body))
		if method == http.MethodGet {
			GetChannelEndpoints(c)
		} else {
			RefreshChannelEndpoints(c)
		}
		assert.Contains(t, recorder.Body.String(), `"success":false`)
		assert.NotContains(t, recorder.Body.String(), upstream.URL)
	}

	for _, body := range []string{`{"url":"http://unconfigured.example"}`, `{"url":123}`, `{"node":"` + strings.Repeat("x", 129) + `"}`, `{broken`, `{"url":"` + strings.Repeat("x", 4096) + `"}`} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Params = gin.Params{{Key: "id", Value: "981601"}}
		c.Set("id", 1)
		c.Set("role", common.RoleRootUser)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/channel/981601/endpoints/refresh", strings.NewReader(body))
		RefreshChannelEndpoints(c)
		assert.Contains(t, recorder.Body.String(), `"success":false`, body)
	}

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Params = gin.Params{{Key: "id", Value: "981601"}}
	c.Set("id", 1)
	c.Set("role", common.RoleRootUser)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel/981601/endpoints", nil)
	GetChannelEndpoints(c)
	var response struct {
		Success bool                     `json:"success"`
		Data    service.ChannelURLStatus `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success, recorder.Body.String())
	assert.Len(t, response.Data.URLs, 2)
	assert.False(t, response.Data.Pending)
	assert.NotContains(t, recorder.Body.String(), channel.Key)
	assert.Zero(t, calls.Load(), "reading or rejecting a request must not issue any upstream probe")
}

func TestStrategyChangeIsAuthorizedAndUsedByTheNextXAIRequest(t *testing.T) {
	setupTaskPluginBindChannelTest(t)
	channel := model.Channel{Id: 981609, Type: constant.ChannelTypeXai, Key: "fixture-secret", BaseURL: common.GetPointer("https://one.example"), Status: common.ChannelStatusEnabled}
	channel.SetSetting(dto.ChannelSettings{BaseURLs: []string{"https://two.example"}, BaseURLStrategy: dto.BaseURLStrategyLatency})
	require.NoError(t, model.DB.Create(&channel).Error)
	previous := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	t.Cleanup(func() { common.MemoryCacheEnabled = previous })
	model.CacheUpdateChannel(&channel)
	for _, role := range []int{common.RoleAdminUser, common.RoleRootUser} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Params = gin.Params{{Key: "id", Value: "981609"}}
		c.Set("id", 2)
		c.Set("role", role)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/channel/981609/endpoints/strategy", strings.NewReader(`{"strategy":"round_robin"}`))
		UpdateChannelEndpointStrategy(c)
		var body struct {
			Success bool
			Data    struct{ Strategy string }
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &body))
		assert.NotContains(t, recorder.Body.String(), channel.Key)
		cached, err := model.CacheGetChannel(channel.Id)
		require.NoError(t, err)
		if role == common.RoleAdminUser {
			require.False(t, body.Success)
			assert.Equal(t, "latency", cached.GetSetting().BaseURLStrategy)
			continue
		}
		require.True(t, body.Success, recorder.Body.String())
		assert.Equal(t, "round_robin", body.Data.Strategy)
		for _, want := range []string{"https://one.example", "https://two.example", "https://one.example"} {
			got, err := service.SelectChannelEndpoint(cached)
			require.NoError(t, err)
			assert.Equal(t, want, got)
		}
		assert.Equal(t, "latency", channel.GetSetting().BaseURLStrategy, "already running attempts keep their snapshot")
	}
}
