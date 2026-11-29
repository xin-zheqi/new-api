package model

import (
	"path/filepath"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestReplicaRequiresCompletedPersistentBlobMigration(t *testing.T) {
	t.Run("empty database", func(t *testing.T) {
		db := openReplicaBlobSchemaTestDB(t)
		err := VerifyPersistentBlobSchema(db)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "upgrade the master")
		assert.False(t, db.Migrator().HasTable(&StoredBlob{}), "readiness checks must not initialize the database")
	})

	t.Run("old schema", func(t *testing.T) {
		db := openReplicaBlobSchemaTestDB(t)
		require.NoError(t, db.AutoMigrate(&legacyTicketAttachment{}, &legacyInvoiceApplication{}, &legacyContentAuditRecord{}))
		err := VerifyPersistentBlobSchema(db)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "upgrade the master")
		assert.True(t, db.Migrator().HasColumn(&legacyTicketAttachment{}, "storage_name"))
		assert.False(t, db.Migrator().HasTable(&StoredBlob{}))
	})

	t.Run("migration must finish before replica starts", func(t *testing.T) {
		db := openReplicaBlobSchemaTestDB(t)
		require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
		require.NoError(t, VerifyPersistentBlobSchema(db))

		// The master has added the new columns but has not yet finished importing
		// file-backed payloads. Merely finding the new schema is insufficient.
		require.NoError(t, db.Exec("ALTER TABLE content_audit_records ADD COLUMN encrypted_details TEXT").Error)
		err := VerifyPersistentBlobSchema(db)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "migration is not complete")
		assert.True(t, db.Migrator().HasColumn(&legacyContentAuditRecord{}, "encrypted_details"))

		require.NoError(t, dropLegacyPersistentFileColumns())
		require.NoError(t, VerifyPersistentBlobSchema(db))
		require.NoError(t, VerifyPersistentBlobSchema(db), "replica restarts must not mutate the schema")
	})

	t.Run("incomplete blob table", func(t *testing.T) {
		db := openReplicaBlobSchemaTestDB(t)
		require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
		require.NoError(t, db.Migrator().DropColumn(&StoredBlob{}, "data"))
		err := VerifyPersistentBlobSchema(db)
		require.Error(t, err)
		assert.Contains(t, err.Error(), "stored_blobs.data is missing")
	})
}

func openReplicaBlobSchemaTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "replica.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	previousDB := DB
	DB = db
	t.Cleanup(func() {
		DB = previousDB
		require.NoError(t, sqlDB.Close())
	})
	return db
}
