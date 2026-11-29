package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGetLogsSelfStatUsesAuthenticatedIDAndPreservesResponse(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	previousLogDB := model.LOG_DB
	model.LOG_DB = db
	t.Cleanup(func() {
		model.LOG_DB = previousLogDB
		assert.NoError(t, connection.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.Log{}))
	now := time.Now().Unix()
	require.NoError(t, db.Create(&[]model.Log{
		{UserId: 10, Username: "previous-name", Type: model.LogTypeConsume, CreatedAt: now - 10, Quota: 100, PromptTokens: 20, CompletionTokens: 30},
		{UserId: 20, Username: "lab-other-user", Type: model.LogTypeConsume, CreatedAt: now - 10, Quota: 900, PromptTokens: 500, CompletionTokens: 500},
	}).Error)

	for _, tc := range []struct {
		name   string
		userID int
	}{
		{name: "authenticated user", userID: 10},
		{name: "missing identity fails closed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Set("id", tc.userID)
			c.Set("username", "lab%user")
			c.Request = httptest.NewRequest(http.MethodGet, "/api/log/self/stat?username=lab-other-user", nil)
			GetLogsSelfStat(c)
			var response struct {
				Success bool           `json:"success"`
				Data    map[string]int `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			if tc.userID == 0 {
				assert.False(t, response.Success)
				assert.Empty(t, response.Data)
				return
			}
			assert.Equal(t, http.StatusOK, recorder.Code)
			assert.True(t, response.Success)
			assert.Equal(t, map[string]int{"quota": 100, "rpm": 1, "tpm": 50}, response.Data)
		})
	}
}
