package oauth

import (
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

var (
	providers = make(map[string]Provider)
	mu        sync.RWMutex
	// customProviderSlugs tracks which providers are custom (can be unregistered)
	customProviderSlugs    = make(map[string]bool)
	customProviderSyncOnce sync.Once
	customProviderReloadMu sync.Mutex
	registryRevision       uint64
)

// Register registers an OAuth provider with the given name
func Register(name string, provider Provider) {
	mu.Lock()
	defer mu.Unlock()
	providers[name] = provider
	registryRevision++
}

// RegisterCustom registers a custom OAuth provider (can be unregistered later)
func RegisterCustom(name string, provider Provider) {
	mu.Lock()
	defer mu.Unlock()
	providers[name] = provider
	customProviderSlugs[name] = true
	registryRevision++
}

// Unregister removes a provider from the registry
func Unregister(name string) {
	mu.Lock()
	defer mu.Unlock()
	delete(providers, name)
	delete(customProviderSlugs, name)
	registryRevision++
}

// GetProvider returns the OAuth provider for the given name
func GetProvider(name string) Provider {
	mu.RLock()
	defer mu.RUnlock()
	return providers[name]
}

// GetAllProviders returns all registered OAuth providers
func GetAllProviders() map[string]Provider {
	mu.RLock()
	defer mu.RUnlock()
	result := make(map[string]Provider, len(providers))
	for k, v := range providers {
		result[k] = v
	}
	return result
}

// GetEnabledCustomProviders returns all enabled custom OAuth providers
func GetEnabledCustomProviders() []*GenericOAuthProvider {
	mu.RLock()
	defer mu.RUnlock()
	var result []*GenericOAuthProvider
	for name, provider := range providers {
		if customProviderSlugs[name] {
			if gp, ok := provider.(*GenericOAuthProvider); ok && gp.IsEnabled() {
				result = append(result, gp)
			}
		}
	}
	return result
}

// IsProviderRegistered checks if a provider is registered
func IsProviderRegistered(name string) bool {
	mu.RLock()
	defer mu.RUnlock()
	_, ok := providers[name]
	return ok
}

// IsCustomProvider checks if a provider is a custom provider
func IsCustomProvider(name string) bool {
	mu.RLock()
	defer mu.RUnlock()
	return customProviderSlugs[name]
}

// LoadCustomProviders loads all custom OAuth providers from the database
func LoadCustomProviders() error {
	if err := ReloadCustomProviders(); err != nil {
		return err
	}
	mu.RLock()
	count := len(customProviderSlugs)
	mu.RUnlock()
	common.SysLog(fmt.Sprintf("Loaded %d custom OAuth providers", count))
	return nil
}

// ReloadCustomProviders reloads a complete custom-provider snapshot.
func ReloadCustomProviders() error {
	// Only one database read can publish a snapshot at a time, preventing an
	// older refresh from overtaking a newer one. Readers do not take this lock.
	customProviderReloadMu.Lock()
	defer customProviderReloadMu.Unlock()
	mu.RLock()
	revision := registryRevision
	mu.RUnlock()

	// Read the complete snapshot before touching the live registry. A transient
	// database failure must not make every node lose its currently working
	// login providers. The replacement itself is a single locked operation, so
	// requests never observe a partially loaded registry.
	customProviders, err := model.GetAllCustomOAuthProviders()
	if err != nil {
		return err
	}

	newProviders := make(map[string]Provider, len(customProviders))
	newSlugs := make(map[string]bool, len(customProviders))
	for _, config := range customProviders {
		provider := NewGenericOAuthProvider(config)
		newProviders[config.Slug] = provider
		newSlugs[config.Slug] = true
	}

	mu.Lock()
	defer mu.Unlock()
	// An administrator may have updated the local registry while the query
	// was in flight. Keep that newer state; the next tick will reconcile the
	// complete shared snapshot instead of resurrecting removed/renamed entries.
	if registryRevision != revision {
		return nil
	}
	for name := range newProviders {
		if _, exists := providers[name]; exists && !customProviderSlugs[name] {
			return fmt.Errorf("custom OAuth slug %q conflicts with a built-in provider", name)
		}
	}
	for name := range customProviderSlugs {
		delete(providers, name)
	}
	for name, provider := range newProviders {
		providers[name] = provider
	}
	customProviderSlugs = newSlugs
	registryRevision++
	return nil
}

// StartCustomProviderSync refreshes the local custom OAuth snapshot on every
// node. OAuth configuration is stored in the shared database, while providers
// are intentionally kept in-process for fast login requests.
func StartCustomProviderSync(interval time.Duration) {
	customProviderSyncOnce.Do(func() {
		if interval <= 0 {
			interval = time.Minute
		}
		go func() {
			ticker := time.NewTicker(interval)
			defer ticker.Stop()
			for range ticker.C {
				if err := ReloadCustomProviders(); err != nil {
					common.SysError("Failed to synchronize custom OAuth providers: " + err.Error())
				}
			}
		}()
	})
}

// RegisterOrUpdateCustomProvider registers or updates a single custom provider
func RegisterOrUpdateCustomProvider(config *model.CustomOAuthProvider) {
	provider := NewGenericOAuthProvider(config)
	mu.Lock()
	defer mu.Unlock()
	providers[config.Slug] = provider
	customProviderSlugs[config.Slug] = true
	registryRevision++
}

// UnregisterCustomProvider unregisters a custom provider by slug
func UnregisterCustomProvider(slug string) {
	Unregister(slug)
}
