package oauth

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// The provider table is isolated from other fixtures. Refuse an existing table
// so these tests cannot remove a real configuration or another test’s data.
func openCustomProviderTestDatabase(t *testing.T, engine string) *gorm.DB {
	t.Helper()
	var driver gorm.Dialector
	switch engine {
	case "mysql":
		dsn := os.Getenv("TEST_MYSQL_DSN")
		if dsn == "" {
			t.Skip("TEST_MYSQL_DSN is not configured; MySQL verification was not run")
		}
		driver = mysql.Open(dsn)
	case "postgres":
		dsn := os.Getenv("TEST_POSTGRES_DSN")
		if dsn == "" {
			t.Skip("TEST_POSTGRES_DSN is not configured; PostgreSQL verification was not run")
		}
		driver = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
	default:
		driver = sqlite.Open(filepath.Join(t.TempDir(), "custom-providers.db"))
	}
	db, err := gorm.Open(driver, &gorm.Config{})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { assert.NoError(t, connection.Close()) })
	versionQuery := "SELECT version()"
	if engine == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("Database: %s", version)
	require.False(t, db.Migrator().HasTable(&model.CustomOAuthProvider{}), "requires an empty, dedicated provider test table")
	require.NoError(t, db.AutoMigrate(&model.CustomOAuthProvider{}))
	t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&model.CustomOAuthProvider{})) })
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB })
	return db
}

func TestCustomProviderReloadMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db := openCustomProviderTestDatabase(t, engine)
			mu.Lock()
			previousProviders, previousSlugs, previousRevision := providers, customProviderSlugs, registryRevision
			builtIn := &OIDCProvider{}
			providers = map[string]Provider{"registry-built-in": builtIn}
			customProviderSlugs = make(map[string]bool)
			registryRevision = 0
			mu.Unlock()
			t.Cleanup(func() {
				mu.Lock()
				providers, customProviderSlugs, registryRevision = previousProviders, previousSlugs, previousRevision
				mu.Unlock()
			})

			first := &model.CustomOAuthProvider{Name: "Original", Slug: "first", Enabled: true}
			renamed := &model.CustomOAuthProvider{Name: "Rename", Slug: "old-slug", Enabled: true}
			removed := &model.CustomOAuthProvider{Name: "Remove", Slug: "removed", Enabled: true}
			for _, config := range []*model.CustomOAuthProvider{first, renamed, removed} {
				require.NoError(t, db.Create(config).Error)
			}
			require.NoError(t, ReloadCustomProviders())
			previousFirst := GetProvider("first").(*GenericOAuthProvider)
			require.Len(t, GetEnabledCustomProviders(), 3)

			// Simulate edits committed by a different node. Local readers adopt the
			// complete database snapshot, including disable, rename and deletion.
			require.NoError(t, db.Model(first).Updates(map[string]interface{}{"name": "Changed", "enabled": false}).Error)
			require.NoError(t, db.Model(renamed).Update("slug", "new-slug").Error)
			require.NoError(t, db.Delete(removed).Error)
			added := &model.CustomOAuthProvider{Name: "Added", Slug: "added", Enabled: true}
			require.NoError(t, db.Create(added).Error)
			require.NoError(t, ReloadCustomProviders())
			require.NoError(t, ReloadCustomProviders())
			require.Len(t, GetAllProviders(), 4)
			assert.Same(t, builtIn, GetProvider("registry-built-in"))
			assert.False(t, IsCustomProvider("registry-built-in"))
			assert.Nil(t, GetProvider("old-slug"))
			assert.Nil(t, GetProvider("removed"))
			assert.True(t, IsCustomProvider("new-slug"))
			assert.Equal(t, "Changed", GetProvider("first").GetName())
			assert.False(t, GetProvider("first").IsEnabled())
			assert.Len(t, GetEnabledCustomProviders(), 2)
			assert.Equal(t, "Original", previousFirst.GetName(), "in-flight logins retain their immutable configuration")
			assert.True(t, previousFirst.IsEnabled())

			// A failed query must retain every currently working provider.
			beforeFailure := GetProvider("added")
			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			model.DB = db.WithContext(ctx)
			assert.ErrorIs(t, ReloadCustomProviders(), context.Canceled)
			model.DB = db
			assert.Same(t, beforeFailure, GetProvider("added"))
			assert.Len(t, GetAllProviders(), 4)

			// Malformed historical data cannot overwrite built-in login methods or
			// partially apply an otherwise valid refresh.
			conflict := &model.CustomOAuthProvider{Name: "Conflict", Slug: "registry-built-in"}
			require.NoError(t, db.Create(conflict).Error)
			assert.ErrorContains(t, ReloadCustomProviders(), "conflicts with a built-in provider")
			assert.Same(t, builtIn, GetProvider("registry-built-in"))
			assert.Same(t, beforeFailure, GetProvider("added"))
			require.NoError(t, db.Delete(conflict).Error)

			// Hold a completed query before publication. Readers keep the old
			// snapshot, and a concurrent local admin update wins over that stale
			// query instead of being silently rolled back.
			queryRead, resume := make(chan struct{}), make(chan struct{})
			require.NoError(t, db.Callback().Query().After("gorm:query").Register("oauth:test-block-refresh", func(tx *gorm.DB) {
				if tx.Statement.Table == "custom_oauth_providers" {
					close(queryRead)
					<-resume
				}
			}))
			done := make(chan error, 1)
			go func() { done <- ReloadCustomProviders() }()
			<-queryRead
			assert.Same(t, beforeFailure, GetProvider("added"))
			assert.Len(t, GetAllProviders(), 4)
			localChange := &model.CustomOAuthProvider{Id: added.Id, Name: "Admin change", Slug: "admin-change", Enabled: true}
			updateErr := db.Model(added).Updates(map[string]interface{}{"name": localChange.Name, "slug": localChange.Slug}).Error
			UnregisterCustomProvider("added")
			RegisterOrUpdateCustomProvider(localChange)
			localProvider := GetProvider("admin-change")
			close(resume)
			reloadErr := <-done
			require.NoError(t, db.Callback().Query().Remove("oauth:test-block-refresh"))
			require.NoError(t, updateErr)
			require.NoError(t, reloadErr)
			assert.Same(t, localProvider, GetProvider("admin-change"))
			assert.Nil(t, GetProvider("added"))
			require.NoError(t, ReloadCustomProviders())
			assert.Equal(t, "Admin change", GetProvider("admin-change").GetName())
			assert.Nil(t, GetProvider("added"))

			require.NoError(t, db.Delete(&model.CustomOAuthProvider{}, []int{first.Id, renamed.Id, added.Id}).Error)
			require.NoError(t, ReloadCustomProviders())
			assert.Empty(t, GetEnabledCustomProviders())
			assert.Equal(t, map[string]Provider{"registry-built-in": builtIn}, GetAllProviders())
		})
	}
}
