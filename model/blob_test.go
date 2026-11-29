package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestStoredBlobCreateReadDelete(t *testing.T) {
	originalDB := DB
	t.Cleanup(func() { DB = originalDB })

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "stored-blob.db")), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	require.NoError(t, db.AutoMigrate(&StoredBlob{}))

	payload := []byte("shared database payload")
	blob, err := CreateStoredBlob(db, StoredBlobKindTicketImage, "application/octet-stream", payload)
	require.NoError(t, err)
	assert.Equal(t, int64(len(payload)), blob.Size)
	assert.NotEmpty(t, blob.SHA256)

	loaded, err := GetStoredBlob(db, blob.ID)
	require.NoError(t, err)
	assert.Equal(t, payload, []byte(loaded.Data))
	assert.Equal(t, blob.SHA256, loaded.SHA256)

	require.NoError(t, DeleteStoredBlobs(db, []string{blob.ID}))
	_, err = GetStoredBlob(db, blob.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
}

func TestDropLegacyPersistentFileColumns(t *testing.T) {
	originalDB := DB
	originalType := common.MainDatabaseType()
	t.Cleanup(func() {
		DB = originalDB
		common.SetMainDatabaseType(originalType)
		initCol()
	})

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "legacy-columns.db")), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	initCol()
	require.NoError(t, db.Exec(`CREATE TABLE ticket_attachments (id integer PRIMARY KEY AUTOINCREMENT, storage_name text, keep_value text)`).Error)
	require.NoError(t, db.Exec(`CREATE UNIQUE INDEX uni_ticket_attachments_storage_name ON ticket_attachments(storage_name)`).Error)
	require.NoError(t, db.Exec(`CREATE INDEX idx_ticket_attachments_keep_value ON ticket_attachments(keep_value)`).Error)
	require.NoError(t, db.Exec(`INSERT INTO ticket_attachments (id, storage_name, keep_value) VALUES (1, 'legacy', 'preserve')`).Error)
	require.NoError(t, db.Exec(`INSERT INTO ticket_attachments (id, storage_name, keep_value) VALUES (10, 'deleted', 'preserve')`).Error)
	require.NoError(t, db.Exec(`DELETE FROM ticket_attachments WHERE id = 10`).Error)
	require.NoError(t, db.Exec(`CREATE TABLE invoice_applications (id integer PRIMARY KEY, pdf_path text)`).Error)
	require.NoError(t, db.Exec(`CREATE TABLE content_audit_records (slot integer PRIMARY KEY, encrypted_details text)`).Error)

	require.NoError(t, dropLegacyPersistentFileColumns())
	assert.False(t, db.Migrator().HasColumn(&TicketAttachment{}, "storage_name"))
	assert.False(t, db.Migrator().HasColumn(&InvoiceApplication{}, "pdf_path"))
	assert.False(t, db.Migrator().HasColumn(&ContentAuditRecord{}, "encrypted_details"))
	var keepValue string
	require.NoError(t, db.Raw("SELECT keep_value FROM ticket_attachments WHERE id = 1").Scan(&keepValue).Error)
	assert.Equal(t, "preserve", keepValue)
	var keptIndexCount int64
	require.NoError(t, db.Raw("SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name = ?", "idx_ticket_attachments_keep_value").Scan(&keptIndexCount).Error)
	assert.Equal(t, int64(1), keptIndexCount)
	require.NoError(t, db.Exec(`INSERT INTO ticket_attachments (keep_value) VALUES ('preserve')`).Error)
	var nextID int64
	require.NoError(t, db.Raw("SELECT max(id) FROM ticket_attachments").Scan(&nextID).Error)
	assert.Equal(t, int64(11), nextID)
}

func TestMigrateLegacyPersistentFilesBeforeDroppingColumns(t *testing.T) {
	originalDB := DB
	t.Cleanup(func() { DB = originalDB })

	legacyRoot := t.TempDir()
	previousRoot := os.Getenv("LEGACY_DATA_DIR")
	require.NoError(t, os.Setenv("LEGACY_DATA_DIR", legacyRoot))
	t.Cleanup(func() { _ = os.Setenv("LEGACY_DATA_DIR", previousRoot) })

	ticketData := []byte("legacy ticket image")
	require.NoError(t, os.MkdirAll(filepath.Join(legacyRoot, "ticket-attachments"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(legacyRoot, "ticket-attachments", "legacy-image.png"), ticketData, 0600))

	pdfData := []byte("%PDF-legacy")
	require.NoError(t, os.MkdirAll(filepath.Join(legacyRoot, "invoices"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(legacyRoot, "invoices", "legacy-invoice.pdf"), pdfData, 0600))

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "legacy-data.db")), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
	require.NoError(t, db.Exec("ALTER TABLE ticket_attachments ADD COLUMN storage_name TEXT").Error)
	require.NoError(t, db.Exec("ALTER TABLE invoice_applications ADD COLUMN pdf_path TEXT").Error)
	require.NoError(t, db.Exec("ALTER TABLE content_audit_records ADD COLUMN encrypted_details TEXT").Error)

	ticket := TicketAttachment{TicketId: 1, MessageId: 1, UploaderId: 1, FileName: "legacy.png", MimeType: "image/png", Size: int64(len(ticketData))}
	require.NoError(t, db.Create(&ticket).Error)
	require.NoError(t, db.Exec("UPDATE ticket_attachments SET storage_name = ? WHERE id = ?", "legacy-image.png", ticket.Id).Error)

	invoice := InvoiceApplication{UserId: 1, ApplicationMonth: "2026-11", InvoiceTitle: "legacy", Status: InvoiceApplicationStatusCompleted}
	require.NoError(t, db.Create(&invoice).Error)
	require.NoError(t, db.Exec("UPDATE invoice_applications SET pdf_path = ? WHERE id = ?", "invoices/legacy-invoice.pdf", invoice.Id).Error)

	audit := ContentAuditRecord{Slot: 1, ID: "legacy-audit", UserID: 1, CreatedAt: 1, DetailBlobID: ""}
	require.NoError(t, db.Create(&audit).Error)
	legacyDetails := "sealed-legacy-details"
	require.NoError(t, db.Exec("UPDATE content_audit_records SET encrypted_details = ? WHERE slot = ?", legacyDetails, audit.Slot).Error)

	require.NoError(t, migrateLegacyPersistentBlobs())
	var migratedTicket legacyTicketAttachment
	require.NoError(t, db.Where("id = ?", ticket.Id).First(&migratedTicket).Error)
	var migratedInvoice legacyInvoiceApplication
	require.NoError(t, db.Where("id = ?", invoice.Id).First(&migratedInvoice).Error)
	var migratedAudit legacyContentAuditRecord
	require.NoError(t, db.Where("slot = ?", audit.Slot).First(&migratedAudit).Error)
	require.NotEmpty(t, migratedTicket.BlobID)
	require.NotEmpty(t, migratedInvoice.BlobID)
	require.NotEmpty(t, migratedAudit.DetailBlobID)

	storedTicket, err := GetStoredBlob(db, migratedTicket.BlobID)
	require.NoError(t, err)
	assert.Equal(t, ticketData, []byte(storedTicket.Data))
	storedInvoice, err := GetStoredBlob(db, migratedInvoice.BlobID)
	require.NoError(t, err)
	assert.Equal(t, pdfData, []byte(storedInvoice.Data))
	storedAudit, err := GetStoredBlob(db, migratedAudit.DetailBlobID)
	require.NoError(t, err)
	assert.Equal(t, []byte(legacyDetails), []byte(storedAudit.Data))
	assert.NoFileExists(t, filepath.Join(legacyRoot, "ticket-attachments", "legacy-image.png"))
	assert.NoFileExists(t, filepath.Join(legacyRoot, "invoices", "legacy-invoice.pdf"))

	require.NoError(t, dropLegacyPersistentFileColumns())
	assert.False(t, db.Migrator().HasColumn(&TicketAttachment{}, "storage_name"))
	assert.False(t, db.Migrator().HasColumn(&InvoiceApplication{}, "pdf_path"))
	assert.False(t, db.Migrator().HasColumn(&ContentAuditRecord{}, "encrypted_details"))
}

func TestLegacyBlobMigrationStopsBeforeDroppingMissingSource(t *testing.T) {
	originalDB := DB
	t.Cleanup(func() { DB = originalDB })

	legacyRoot := t.TempDir()
	previousRoot := os.Getenv("LEGACY_DATA_DIR")
	require.NoError(t, os.Setenv("LEGACY_DATA_DIR", legacyRoot))
	t.Cleanup(func() { _ = os.Setenv("LEGACY_DATA_DIR", previousRoot) })

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "missing-legacy-data.db")), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}))
	require.NoError(t, db.Exec("ALTER TABLE ticket_attachments ADD COLUMN storage_name TEXT").Error)
	ticket := TicketAttachment{TicketId: 1, MessageId: 1, UploaderId: 1, FileName: "missing.png", MimeType: "image/png", Size: 10}
	require.NoError(t, db.Create(&ticket).Error)
	require.NoError(t, db.Exec("UPDATE ticket_attachments SET storage_name = ? WHERE id = ?", "missing.png", ticket.Id).Error)

	err = migrateLegacyPersistentBlobs()
	require.Error(t, err)
	hasColumn, schemaErr := databaseHasColumn(&TicketAttachment{}, "storage_name")
	require.NoError(t, schemaErr)
	assert.True(t, hasColumn)
	var count int64
	require.NoError(t, db.Model(&StoredBlob{}).Count(&count).Error)
	assert.Zero(t, count)
}

func TestLegacyAuditBlobMigrationStopsBeforeDroppingMissingSource(t *testing.T) {
	originalDB := DB
	originalRoot := os.Getenv("LEGACY_DATA_DIR")
	t.Cleanup(func() {
		DB = originalDB
		_ = os.Setenv("LEGACY_DATA_DIR", originalRoot)
	})

	legacyRoot := t.TempDir()
	require.NoError(t, os.Setenv("LEGACY_DATA_DIR", legacyRoot))
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "missing-audit-data.db")), &gorm.Config{})
	require.NoError(t, err)
	DB = db
	require.NoError(t, db.AutoMigrate(&StoredBlob{}, &ContentAuditRecord{}))
	require.NoError(t, db.Exec("ALTER TABLE content_audit_records ADD COLUMN encrypted_details TEXT").Error)
	audit := ContentAuditRecord{Slot: 1, ID: "missing-audit", UserID: 1, CreatedAt: 1, DetailBlobID: ""}
	require.NoError(t, db.Create(&audit).Error)

	err = migrateLegacyPersistentBlobs()
	require.Error(t, err)
	hasColumn, schemaErr := databaseHasColumn(&ContentAuditRecord{}, "encrypted_details")
	require.NoError(t, schemaErr)
	assert.True(t, hasColumn)
	var count int64
	require.NoError(t, db.Model(&StoredBlob{}).Count(&count).Error)
	assert.Zero(t, count)
}
