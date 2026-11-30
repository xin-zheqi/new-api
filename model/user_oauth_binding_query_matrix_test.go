package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUserOAuthBindingSummaryDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, reads := openWorkspaceActivityTestDatabase(t, engine, false)
			for _, table := range []any{&UserOAuthBinding{}, &CustomOAuthProvider{}} {
				require.False(t, db.Migrator().HasTable(table), "requires an isolated database")
			}
			require.NoError(t, db.AutoMigrate(&UserOAuthBinding{}, &CustomOAuthProvider{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&UserOAuthBinding{}, &CustomOAuthProvider{})) })
			previousDB := DB
			DB = db
			t.Cleanup(func() { DB = previousDB })
			providers := []CustomOAuthProvider{
				{Id: 41, Name: "Campus login", Slug: "campus", Icon: "school", Enabled: true, ClientSecret: "private-campus-secret", AccessPolicy: "private-policy"},
				{Id: 42, Name: "Disabled provider", Slug: "disabled", Icon: "lock", Enabled: false, ClientSecret: "private-disabled-secret"},
			}
			require.NoError(t, db.Create(&providers).Error)
			bindings := []UserOAuthBinding{
				{Id: 11, UserId: 101, ProviderId: 41, ProviderUserId: "campus-user"},
				{Id: 12, UserId: 101, ProviderId: 42, ProviderUserId: "disabled-user"},
				{Id: 13, UserId: 101, ProviderId: 999, ProviderUserId: "orphan-user"},
				{Id: 14, UserId: 102, ProviderId: 41, ProviderUserId: "other-user"},
			}
			require.NoError(t, db.Create(&bindings).Error)
			reads.queries = 0
			got, err := GetUserOAuthBindingSummaries(101)
			require.NoError(t, err)
			assert.Equal(t, 1, reads.queries, "loading a binding list must not query once per provider")
			assert.Equal(t, []UserOAuthBindingSummary{
				{ProviderId: 41, ProviderName: "Campus login", ProviderSlug: "campus", ProviderIcon: "school", ProviderUserId: "campus-user"},
				{ProviderId: 42, ProviderName: "Disabled provider", ProviderSlug: "disabled", ProviderIcon: "lock", ProviderUserId: "disabled-user"},
			}, got, "orphan providers are omitted, disabled providers remain visible, and other users are excluded")
			// Account settings keep the same five public fields and never expose
			// provider credentials, policy contents, or another user's identity.
			payload, err := common.Marshal(got)
			require.NoError(t, err)
			var decoded []map[string]any
			require.NoError(t, common.Unmarshal(payload, &decoded))
			require.Len(t, decoded, 2)
			assert.Equal(t, map[string]any{
				"provider_id": float64(41), "provider_name": "Campus login",
				"provider_slug": "campus", "provider_icon": "school", "provider_user_id": "campus-user",
			}, decoded[0])
			other, err := GetUserOAuthBindingSummaries(102)
			require.NoError(t, err)
			require.Len(t, other, 1)
			assert.Equal(t, "other-user", other[0].ProviderUserId)
			empty, err := GetUserOAuthBindingSummaries(103)
			require.NoError(t, err)
			payload, err = common.Marshal(empty)
			require.NoError(t, err)
			assert.JSONEq(t, "[]", string(payload), "empty bindings stay an array in API responses")
			require.NoError(t, db.Migrator().DropTable(&CustomOAuthProvider{}))
			_, err = GetUserOAuthBindingSummaries(101)
			assert.Error(t, err, "query failures must reach the controller instead of returning a partial success")
		})
	}
}
