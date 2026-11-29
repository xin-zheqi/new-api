package controller

import (
	"context"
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

func setupWorkspaceHTTPTest(t *testing.T, userId int) (*gorm.DB, *gin.Engine) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.UserSubscription{}, &model.SubscriptionPlan{}, &model.Ticket{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB; assert.NoError(t, connection.Close()) })
	server := gin.New()
	server.GET("/api/user/self/workspace", func(c *gin.Context) {
		c.Set("id", userId)
		c.Next()
	}, GetUserWorkspace)
	return db, server
}

func TestWorkspaceHTTPReturnsOnlyBoundedAuthenticatedUserResources(t *testing.T) {
	db, server := setupWorkspaceHTTPTest(t, 7)
	now := common.GetTimestamp()
	plan := model.SubscriptionPlan{Title: "Current plan title", Enabled: true}
	require.NoError(t, db.Create(&plan).Error)
	subscriptions := []model.UserSubscription{
		{UserId: 7, PlanId: plan.Id, PlanTitleSnapshot: "Original plan title", Status: "active", EndTime: now + 3600, AmountTotal: 100, AmountUsed: 100, NextResetTime: now + 1800, PrevUserGroup: "private-previous-group", PaidCurrency: "USD", PaidAmountMicros: 5000000},
		{UserId: 7, PlanId: plan.Id, Status: "active", EndTime: now + 7200, AmountTotal: 200, AmountUsed: 20},
		{UserId: 7, PlanId: plan.Id, PlanTitleSnapshot: "Third plan", Status: "active", EndTime: now + 10800},
		{UserId: 7, PlanId: plan.Id, PlanTitleSnapshot: "Fourth plan", Status: "active", EndTime: now + 14400},
		{UserId: 8, PlanId: plan.Id, PlanTitleSnapshot: "Other user subscription", Status: "active", EndTime: now + 1800},
	}
	require.NoError(t, db.Create(&subscriptions).Error)
	activeSlot := 1
	ticket := model.Ticket{UserId: 7, Title: "Support needed", Status: model.TicketStatusWaitingUser, ActiveSlot: &activeSlot, LastMessageAt: now, MessageCount: 2}
	require.NoError(t, db.Create(&ticket).Error)
	require.NoError(t, db.Create(&model.Ticket{UserId: 8, Title: "Other user ticket", Status: model.TicketStatusWaitingAdmin, ActiveSlot: &activeSlot}).Error)

	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace?user_id=8&limit=1000&page_size=1000", nil))
	require.Equal(t, http.StatusOK, response.Code)
	expected, err := common.Marshal(gin.H{
		"success": true, "message": "",
		"data": model.UserWorkspace{
			Subscriptions: model.WorkspaceSubscriptions{
				Total: 4,
				Items: []model.WorkspaceSubscription{
					{Id: subscriptions[0].Id, PlanId: plan.Id, Title: "Original plan title", AmountTotal: 100, AmountUsed: 100, EndTime: now + 3600, NextResetTime: now + 1800},
					{Id: subscriptions[1].Id, PlanId: plan.Id, Title: plan.Title, AmountTotal: 200, AmountUsed: 20, EndTime: now + 7200},
					{Id: subscriptions[2].Id, PlanId: plan.Id, Title: "Third plan", EndTime: now + 10800},
				},
			},
			Ticket: &model.WorkspaceTicket{Id: ticket.Id, Title: ticket.Title, Status: ticket.Status, LastMessageAt: now},
		},
	})
	require.NoError(t, err)
	assert.JSONEq(t, string(expected), response.Body.String())
	for _, privateValue := range []string{"Other user", "private-previous-group", "paid_currency", "paid_amount_micros", "user_id", "messages", "attachments"} {
		assert.NotContains(t, response.Body.String(), privateValue)
	}
}

func TestWorkspaceHTTPEmptyResourcesHaveStableJSONShape(t *testing.T) {
	_, server := setupWorkspaceHTTPTest(t, 7)
	response := httptest.NewRecorder()
	server.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/user/self/workspace", nil))
	require.Equal(t, http.StatusOK, response.Code)
	assert.JSONEq(t, `{"success":true,"message":"","data":{"subscriptions":{"total":0,"items":[]},"ticket":null}}`, response.Body.String())
}

func TestWorkspaceHTTPFailuresDoNotBecomeEmptySummaries(t *testing.T) {
	for _, scenario := range []string{"subscription query", "title query", "ticket query", "canceled request", "missing authenticated user"} {
		t.Run(scenario, func(t *testing.T) {
			userId := 7
			if scenario == "missing authenticated user" {
				userId = 0
			}
			db, server := setupWorkspaceHTTPTest(t, userId)
			request := httptest.NewRequest(http.MethodGet, "/api/user/self/workspace?user_id=7", nil)
			switch scenario {
			case "subscription query":
				require.NoError(t, db.Migrator().DropTable(&model.UserSubscription{}))
			case "title query":
				require.NoError(t, db.Create(&model.UserSubscription{UserId: 7, PlanId: 1, Status: "active", EndTime: common.GetTimestamp() + 3600}).Error)
				require.NoError(t, db.Migrator().DropTable(&model.SubscriptionPlan{}))
			case "ticket query":
				require.NoError(t, db.Migrator().DropTable(&model.Ticket{}))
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
			assert.NotEmpty(t, output["message"])
			assert.NotContains(t, output, "data")
		})
	}
}
