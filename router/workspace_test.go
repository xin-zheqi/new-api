package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestWorkspaceRouteRequiresUserAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	server := gin.New()
	SetApiRouter(server)
	for _, path := range []string{"/api/user/self/workspace?user_id=1", "/api/user/self/workspace/activity?logs=true&usage=true&user_id=1"} {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		require.Equal(t, http.StatusUnauthorized, response.Code)
		assert.NotContains(t, response.Body.String(), "subscriptions")
		assert.NotContains(t, response.Body.String(), "hourly")
	}
}

func TestWorkspaceRoutePreventsCachingSuccessAndQueryFailures(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSubscription{}, &model.Ticket{}, &model.QuotaData{}))
	previousDB, previousRedis, previousExport := model.DB, common.RedisEnabled, common.DataExportEnabled
	model.DB, common.RedisEnabled, common.DataExportEnabled = db, false, true
	t.Cleanup(func() {
		model.DB, common.RedisEnabled, common.DataExportEnabled = previousDB, previousRedis, previousExport
		assert.NoError(t, connection.Close())
	})
	accessToken := "workspace-test-access-token"
	user := model.User{
		Username: "workspace-user", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, AccessToken: &accessToken, AuthVersion: 1,
	}
	require.NoError(t, db.Create(&user).Error)
	server := gin.New()
	SetApiRouter(server)

	for _, route := range []struct {
		path  string
		table any
	}{
		{path: "/api/user/self/workspace", table: &model.Ticket{}},
		{path: "/api/user/self/workspace/activity?usage=true", table: &model.QuotaData{}},
	} {
		t.Run(route.path, func(t *testing.T) {
			for _, scenario := range []struct {
				name    string
				success bool
			}{
				{name: "success", success: true},
				{name: "query failure", success: false},
			} {
				t.Run(scenario.name, func(t *testing.T) {
					if !scenario.success {
						require.NoError(t, db.Migrator().DropTable(route.table))
					}
					request := httptest.NewRequest(http.MethodGet, route.path, nil)
					request.Header.Set("Authorization", "Bearer "+accessToken)
					response := httptest.NewRecorder()
					server.ServeHTTP(response, request)
					require.Equal(t, http.StatusOK, response.Code)
					var output map[string]any
					require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
					require.Equal(t, scenario.success, output["success"])
					assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
					assert.Contains(t, response.Header().Get("Cache-Control"), "private")
					assert.Equal(t, "no-cache", response.Header().Get("Pragma"))
					assert.Equal(t, "0", response.Header().Get("Expires"))
				})
			}
		})
	}
}
