package controller

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupWorkspaceActivityHTTPTest(t *testing.T, userId int) (*gorm.DB, *gorm.DB, *gin.Engine) {
	t.Helper()
	databases := make([]*gorm.DB, 2)
	for i := range databases {
		db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
		require.NoError(t, err)
		connection, err := db.DB()
		require.NoError(t, err)
		connection.SetMaxOpenConns(1)
		t.Cleanup(func() { assert.NoError(t, connection.Close()) })
		databases[i] = db
	}
	require.NoError(t, databases[0].AutoMigrate(&model.QuotaData{}))
	require.NoError(t, databases[1].AutoMigrate(&model.Log{}))
	previousDB, previousLogDB, previousExport, previousLogConsume := model.DB, model.LOG_DB, common.DataExportEnabled, common.LogConsumeEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	model.DB, model.LOG_DB, common.DataExportEnabled = databases[0], databases[1], true
	common.LogConsumeEnabled = true
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.DataExportEnabled = previousDB, previousLogDB, previousExport
		common.LogConsumeEnabled = previousLogConsume
		common.SetDatabaseTypes(previousMainType, previousLogType)
	})
	server := gin.New()
	server.GET("/api/user/self/workspace/activity", middleware.DisableCache(), func(c *gin.Context) {
		c.Set("id", userId)
		c.Next()
	}, GetUserWorkspaceActivity)
	return databases[0], databases[1], server
}

func TestWorkspaceActivityHTTPReturnsOwnedMinimalLogsAndHourlyUsage(t *testing.T) {
	db, logDB, server := setupWorkspaceActivityHTTPTest(t, 7)
	now := common.GetTimestamp()
	hour := now - now%3600
	for _, entry := range []model.Log{
		{UserId: 7, CreatedAt: now - 1, Type: model.LogTypeConsume, ModelName: "research-model", TokenName: "research-token", Quota: 300, PromptTokens: 10, CompletionTokens: 20, UseTime: 2, IsStream: true, RequestId: "own-request", Content: "private-content", Other: `{"admin_info":{"secret":"private-metadata"}}`, Ip: "private-ip"},
		{UserId: 8, CreatedAt: now - 1, Type: model.LogTypeError, ModelName: "other-user-model"},
	} {
		require.NoError(t, logDB.Create(&entry).Error)
	}
	for _, entry := range []model.QuotaData{
		{UserID: 7, CreatedAt: hour, ModelName: "model-a", Count: 1, Quota: 100, TokenUsed: 10},
		{UserID: 7, CreatedAt: hour, ModelName: "model-b", Count: 2, Quota: 200, TokenUsed: 20},
		{UserID: 8, CreatedAt: hour, Count: 50, Quota: 5000, TokenUsed: 500},
	} {
		require.NoError(t, db.Create(&entry).Error)
	}
	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?logs=true&usage=true&user_id=8&username=other&start_timestamp="+strconv.FormatInt(hour-3600, 10), nil))
	require.Equal(t, http.StatusOK, response.Code)
	var output struct {
		Success bool                        `json:"success"`
		Data    model.UserWorkspaceActivity `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
	require.True(t, output.Success)
	require.NotNil(t, output.Data.Logs)
	assert.EqualValues(t, 7*86400, output.Data.Logs.EndTimestamp-output.Data.Logs.StartTimestamp)
	require.Len(t, output.Data.Logs.Items, 1)
	assert.Equal(t, model.WorkspaceActivityLog{CreatedAt: now - 1, ModelName: "research-model", TokenName: "research-token", Type: 2, Quota: 300, PromptTokens: 10, CompletionTokens: 20, UseTime: 2, RequestId: "own-request", IsStream: true}, output.Data.Logs.Items[0])
	require.NotNil(t, output.Data.Usage)
	require.True(t, output.Data.Usage.Enabled)
	assert.EqualValues(t, 300, output.Data.Usage.Quota)
	assert.EqualValues(t, 3, output.Data.Usage.Count)
	assert.EqualValues(t, 30, output.Data.Usage.TokenUsed)
	assert.Equal(t, []model.WorkspaceActivityHour{{CreatedAt: hour, Quota: 300, Count: 3, TokenUsed: 30}}, output.Data.Usage.Hourly)
	for _, sensitive := range []string{"other-user-model", "content", "admin_info", "private-", "user_id", "channel", "other", "ip"} {
		assert.NotContains(t, response.Body.String(), sensitive)
	}
	assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
}

func TestWorkspaceActivityHTTPSectionsDoNotReadUnrequestedDatabases(t *testing.T) {
	for _, scenario := range []struct {
		name  string
		query string
	}{
		{name: "logs", query: "logs=true&start_timestamp=invalid"},
		{name: "usage", query: "usage=true"},
		{name: "disabled usage", query: "usage=true"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			_, _, server := setupWorkspaceActivityHTTPTest(t, 7)
			switch scenario.name {
			case "logs":
				model.DB = nil
			case "usage":
				model.LOG_DB = nil
			case "disabled usage":
				common.DataExportEnabled = false
				model.DB, model.LOG_DB = nil, nil
			}
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?"+scenario.query, nil))
			require.Equal(t, http.StatusOK, response.Code)
			var output map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			require.Equal(t, true, output["success"])
			data := output["data"].(map[string]any)
			switch scenario.name {
			case "logs":
				assert.NotContains(t, data, "usage")
				assert.Equal(t, []any{}, data["logs"].(map[string]any)["items"])
			case "usage":
				assert.NotContains(t, data, "logs")
				usage := data["usage"].(map[string]any)
				assert.Equal(t, true, usage["enabled"])
				assert.Equal(t, float64(0), usage["quota"])
				assert.Equal(t, []any{}, usage["hourly"])
			case "disabled usage":
				assert.Equal(t, map[string]any{"usage": map[string]any{"enabled": false}}, data)
			}
		})
	}
}

func TestWorkspaceActivityHTTPLogsUseEventTimeAndStableIDOrder(t *testing.T) {
	_, logDB, server := setupWorkspaceActivityHTTPTest(t, 7)
	now := common.GetTimestamp()
	for _, entry := range []model.Log{
		{UserId: 7, CreatedAt: now - 2, Type: model.LogTypeConsume, RequestId: "earlier"},
		{UserId: 7, CreatedAt: now - 1, Type: model.LogTypeConsume, RequestId: "same-time-first"},
		{UserId: 7, CreatedAt: now - 1, Type: model.LogTypeError, RequestId: "same-time-second"},
		{UserId: 7, CreatedAt: now - 3, Type: model.LogTypeError, RequestId: "late-written-old-event"},
	} {
		require.NoError(t, logDB.Create(&entry).Error)
	}
	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?logs=true", nil))
	require.Equal(t, http.StatusOK, response.Code)
	var output struct {
		Success bool                        `json:"success"`
		Data    model.UserWorkspaceActivity `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
	require.True(t, output.Success)
	requests := make([]string, 0, len(output.Data.Logs.Items))
	for _, item := range output.Data.Logs.Items {
		requests = append(requests, item.RequestId)
	}
	assert.Equal(t, []string{"same-time-second", "same-time-first", "earlier", "late-written-old-event"}, requests)
}

func TestWorkspaceActivityHTTPValidatesTimeBoundsAndSectionFlags(t *testing.T) {
	now := common.GetTimestamp()
	for _, query := range []string{
		"", "logs=false&usage=false", "logs=1", "usage=TRUE", "logs=true&logs=false",
		"usage=true&start_timestamp=", "usage=true&start_timestamp=-1", "usage=true&end_timestamp=0",
		"usage=true&start_timestamp=9223372036854775808", "usage=true&start_timestamp=1&start_timestamp=2",
		"usage=true&start_timestamp=1600000000&end_timestamp=1599999999",
		"usage=true&start_timestamp=1600000000&end_timestamp=1602592001",
		"usage=true&end_timestamp=" + strconv.FormatInt(now+86400, 10),
	} {
		t.Run(query, func(t *testing.T) {
			_, _, server := setupWorkspaceActivityHTTPTest(t, 7)
			model.DB, model.LOG_DB = nil, nil
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?"+query, nil))
			require.Equal(t, http.StatusBadRequest, response.Code)
			var output map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			assert.Equal(t, false, output["success"])
			assert.NotContains(t, output, "data")
			assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
		})
	}
}

func TestWorkspaceActivityHTTPReportsActualInclusiveHourBoundaries(t *testing.T) {
	for _, scenario := range []struct {
		name, query string
		start, end  int64
	}{
		{name: "unaligned 24-hour interval", query: "start_timestamp=1600000123&end_timestamp=1600086523", start: 1599998400, end: 1600084800},
		{name: "25-hour local day", query: "start_timestamp=1599998400&end_timestamp=1600088400", start: 1599998400, end: 1600088400},
		{name: "maximum 30-day interval", query: "start_timestamp=1599998400&end_timestamp=1602590400", start: 1599998400, end: 1602590400},
		{name: "unaligned maximum 30-day interval", query: "start_timestamp=1600000123&end_timestamp=1602592123", start: 1599998400, end: 1602590400},
		{name: "same partial hour", query: "start_timestamp=1600000123&end_timestamp=1600000200", start: 1599998400, end: 1599998400},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			db, _, server := setupWorkspaceActivityHTTPTest(t, 7)
			// The end is an inclusive bucket start, so even the partial last
			// hour participates in the aggregate and must not be discarded.
			require.NoError(t, db.Create(&model.QuotaData{UserID: 7, CreatedAt: scenario.end, Count: 2, Quota: 30, TokenUsed: 40}).Error)
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?usage=true&"+scenario.query, nil))
			require.Equal(t, http.StatusOK, response.Code)
			var output struct {
				Success bool                        `json:"success"`
				Data    model.UserWorkspaceActivity `json:"data"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			require.True(t, output.Success)
			require.NotNil(t, output.Data.Usage)
			assert.Equal(t, scenario.start, output.Data.Usage.StartTimestamp)
			assert.Equal(t, scenario.end, output.Data.Usage.EndTimestamp)
			assert.EqualValues(t, 3600, output.Data.Usage.BucketSeconds)
			assert.Equal(t, []model.WorkspaceActivityHour{{CreatedAt: scenario.end, Quota: 30, Count: 2, TokenUsed: 40}}, output.Data.Usage.Hourly)
			assert.EqualValues(t, 30, output.Data.Usage.Quota)
		})
	}
}

func TestWorkspaceActivityHTTPAcceptsOnlySupportedUsagePeriods(t *testing.T) {
	_, _, server := setupWorkspaceActivityHTTPTest(t, 7)
	for _, duration := range []int64{3600, 10800, 18000, 43200, 86400, 259200, 604800, 1296000, 2592000} {
		t.Run(strconv.FormatInt(duration, 10), func(t *testing.T) {
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?usage=true&range_seconds="+strconv.FormatInt(duration, 10), nil))
			require.Equal(t, http.StatusOK, response.Code)
			var output struct {
				Success bool                        `json:"success"`
				Data    model.UserWorkspaceActivity `json:"data"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			require.True(t, output.Success)
			require.NotNil(t, output.Data.Usage)
			usage := output.Data.Usage
			bucket := int64(3600)
			if duration == 3600 {
				bucket = 300
			} else if duration == 10800 || duration == 18000 {
				bucket = 900
			}
			assert.Equal(t, bucket, usage.BucketSeconds)
			assert.Zero(t, usage.StartTimestamp%bucket)
			assert.Zero(t, usage.EndTimestamp%bucket)
			assert.Equal(t, duration, usage.EndTimestamp-usage.StartTimestamp)
			assert.Empty(t, usage.Hourly)
		})
	}
}

func TestWorkspaceActivityHTTPDisabledConsumptionLogsRetainHourlyUsage(t *testing.T) {
	db, _, server := setupWorkspaceActivityHTTPTest(t, 7)
	common.LogConsumeEnabled = false
	model.LOG_DB = nil
	now := common.GetTimestamp()
	hour := now - now%3600
	require.NoError(t, db.Create(&model.QuotaData{UserID: 7, CreatedAt: hour, Count: 2, Quota: 30, TokenUsed: 40}).Error)
	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?usage=true&range_seconds=3600", nil))
	require.Equal(t, http.StatusOK, response.Code)
	var output struct {
		Success bool                        `json:"success"`
		Data    model.UserWorkspaceActivity `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
	require.True(t, output.Success)
	require.NotNil(t, output.Data.Usage)
	assert.EqualValues(t, 3600, output.Data.Usage.BucketSeconds)
	assert.Equal(t, []model.WorkspaceActivityHour{{CreatedAt: hour, Quota: 30, Count: 2, TokenUsed: 40}}, output.Data.Usage.Hourly)
}

func TestWorkspaceActivityHTTPShortPeriodsUseRecordedSubhourBuckets(t *testing.T) {
	for _, scenario := range []struct {
		duration, bucket int64
	}{
		{duration: 3600, bucket: 300},
		{duration: 10800, bucket: 900},
		{duration: 18000, bucket: 900},
	} {
		t.Run(strconv.FormatInt(scenario.duration, 10), func(t *testing.T) {
			_, logDB, server := setupWorkspaceActivityHTTPTest(t, 7)
			now := common.GetTimestamp()
			require.NoError(t, logDB.Create(&model.Log{UserId: 7, CreatedAt: now - 1, Type: model.LogTypeConsume, Quota: 300, PromptTokens: 10, CompletionTokens: 20}).Error)
			require.NoError(t, logDB.Create(&model.Log{UserId: 7, CreatedAt: now - 1, Type: model.LogTypeError, Quota: 900}).Error)
			require.NoError(t, logDB.Create(&model.Log{UserId: 8, CreatedAt: now - 1, Type: model.LogTypeConsume, Quota: 900}).Error)
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?usage=true&range_seconds="+strconv.FormatInt(scenario.duration, 10), nil))
			require.Equal(t, http.StatusOK, response.Code)
			var output struct {
				Success bool                        `json:"success"`
				Data    model.UserWorkspaceActivity `json:"data"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			require.True(t, output.Success)
			require.NotNil(t, output.Data.Usage)
			usage := output.Data.Usage
			assert.Equal(t, scenario.bucket, usage.BucketSeconds)
			assert.Zero(t, usage.StartTimestamp%scenario.bucket)
			assert.Zero(t, usage.EndTimestamp%scenario.bucket)
			assert.Equal(t, scenario.duration, usage.EndTimestamp-usage.StartTimestamp)
			require.Len(t, usage.Hourly, 1)
			assert.Equal(t, model.WorkspaceActivityHour{CreatedAt: (now - 1) / scenario.bucket * scenario.bucket, Quota: 300, Count: 1, TokenUsed: 30}, usage.Hourly[0])
			assert.EqualValues(t, 300, usage.Quota)
			assert.EqualValues(t, 1, usage.Count)
			assert.EqualValues(t, 30, usage.TokenUsed)
		})
	}
}

func TestWorkspaceActivityHTTPRejectsUnsupportedUsagePeriodsBeforeQuery(t *testing.T) {
	_, _, server := setupWorkspaceActivityHTTPTest(t, 7)
	model.DB, model.LOG_DB = nil, nil
	for _, query := range []string{
		"usage=true&range_seconds=7200",
		"usage=true&range_seconds=invalid",
		"usage=true&range_seconds=3600&range_seconds=10800",
		"usage=true&range_seconds=3600&start_timestamp=1600000000",
		"usage=true&range_seconds=3600&end_timestamp=1600000000",
	} {
		t.Run(query, func(t *testing.T) {
			response := httptest.NewRecorder()
			server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?"+query, nil))
			require.Equal(t, http.StatusBadRequest, response.Code)
			var output map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			assert.Equal(t, false, output["success"])
			assert.NotContains(t, output, "data")
		})
	}
}

func TestWorkspaceActivityHTTPFailureDoesNotExposePartialOrZeroData(t *testing.T) {
	for _, scenario := range []string{"log query", "usage query", "canceled request", "missing authenticated user"} {
		t.Run(scenario, func(t *testing.T) {
			userID := 7
			if scenario == "missing authenticated user" {
				userID = 0
			}
			db, logDB, server := setupWorkspaceActivityHTTPTest(t, userID)
			request := httptest.NewRequest(http.MethodGet, "/api/user/self/workspace/activity?logs=true&usage=true", nil)
			switch scenario {
			case "log query":
				require.NoError(t, logDB.Migrator().DropTable(&model.Log{}))
			case "usage query":
				require.NoError(t, db.Migrator().DropTable(&model.QuotaData{}))
			case "canceled request":
				ctx, cancel := context.WithCancel(request.Context())
				cancel()
				request = request.WithContext(ctx)
			}
			response := httptest.NewRecorder()
			server.ServeHTTP(response, request)
			require.Equal(t, http.StatusOK, response.Code)
			var output map[string]any
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
			assert.Equal(t, false, output["success"])
			assert.NotContains(t, output, "data")
			assert.NotEmpty(t, output["message"])
		})
	}
}
