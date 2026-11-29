package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDisabledInvitationEndpointsDoNotAccessDatabase(t *testing.T) {
	previousDB, previousEnabled := model.DB, common.IsInvitationRewardEnabled()
	model.DB = nil
	common.SetInvitationRewardEnabled(false)
	t.Cleanup(func() { model.DB = previousDB; common.SetInvitationRewardEnabled(previousEnabled) })
	server := gin.New()
	server.GET("/aff", GetAffCode)
	server.POST("/transfer", TransferAffQuota)
	for _, request := range []struct{ method, path string }{{http.MethodGet, "/aff"}, {http.MethodPost, "/transfer"}} {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest(request.method, request.path, strings.NewReader(`{"quota":500000}`)))
		var output struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &output))
		assert.False(t, output.Success)
	}
}

func TestInvitationRewardOptionRejectsNonBooleanValues(t *testing.T) {
	for _, value := range []string{"true", "false", " TRUE "} {
		normalized, err := normalizeOptionUpdateValue(common.InvitationRewardOption, value, "localhost")
		require.NoError(t, err)
		assert.Equal(t, strings.ToLower(strings.TrimSpace(value)), normalized)
	}
	for _, value := range []string{"", "0", "enabled"} {
		_, err := normalizeOptionUpdateValue(common.InvitationRewardOption, value, "localhost")
		assert.Error(t, err)
	}
}
