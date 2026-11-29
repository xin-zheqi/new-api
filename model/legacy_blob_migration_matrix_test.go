package model

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/contentaudit"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// These fixtures freeze the scalar columns and indexes of the file-backed
// models in c47ed998f. Building the old schema first catches upgrade failures
// that adding legacy columns to the current schema would conceal.
type blobUpgradeLegacyTicket struct {
	Id          int
	TicketId    int `gorm:"index"`
	MessageId   int `gorm:"uniqueIndex"`
	UploaderId  int
	StorageName string `gorm:"type:varchar(64);not null;uniqueIndex"`
	FileName    string `gorm:"type:varchar(255);not null"`
	MimeType    string `gorm:"type:varchar(32);not null"`
	Size        int64  `gorm:"bigint;not null"`
	Width       int    `gorm:"not null"`
	Height      int    `gorm:"not null"`
	CreatedAt   int64  `gorm:"bigint;autoCreateTime"`
}

func (blobUpgradeLegacyTicket) TableName() string { return "ticket_attachments" }

type blobUpgradeLegacyInvoice struct {
	Id                int
	UserId            int    `gorm:"index;index:idx_user_invoice_month,priority:1"`
	ApplicationMonth  string `gorm:"type:varchar(7);index:idx_user_invoice_month,priority:2"`
	InvoiceTitle      string `gorm:"type:varchar(255);not null"`
	TaxpayerId        string `gorm:"type:varchar(32)"`
	BankName          string `gorm:"type:varchar(255)"`
	Remark            string `gorm:"type:text"`
	LegacyTotalAmount int64  `gorm:"column:total_amount;type:bigint;not null;default:0"`
	TotalAmountMicros int64  `gorm:"type:bigint;not null;default:0"`
	Currency          string `gorm:"type:varchar(8);not null;default:''"`
	Status            string `gorm:"type:varchar(32);not null;default:'pending';index;index:idx_invoice_status_created,priority:1"`
	PDFPath           string `gorm:"type:text"`
	PDFName           string `gorm:"type:varchar(255)"`
	RejectionReason   string `gorm:"type:text"`
	RejectedAt        int64  `gorm:"bigint"`
	RejectedBy        int    `gorm:"index"`
	CreatedAt         int64  `gorm:"bigint;autoCreateTime;index:idx_invoice_status_created,priority:2"`
	CompletedAt       int64  `gorm:"bigint"`
	UpdatedAt         int64  `gorm:"bigint;autoUpdateTime"`
}

func (blobUpgradeLegacyInvoice) TableName() string { return "invoice_applications" }

type blobUpgradeLegacyAudit struct {
	Slot             int    `gorm:"primaryKey;autoIncrement:false"`
	ID               string `gorm:"size:36;uniqueIndex"`
	UserID           int    `gorm:"index:idx_content_audit_owner_time,priority:1"`
	CreatedAt        int64  `gorm:"index;index:idx_content_audit_owner_time,priority:2"`
	RequestID        string `gorm:"size:128"`
	TokenName        string `gorm:"size:255"`
	Model            string `gorm:"size:255"`
	Endpoint         string `gorm:"size:255"`
	Action           string `gorm:"size:16"`
	MatchCount       int
	EncryptedDetails string `gorm:"size:262144"`
}

func (blobUpgradeLegacyAudit) TableName() string { return "content_audit_records" }

type blobUpgradeFixture struct {
	ticket    blobUpgradeLegacyTicket
	invoice   blobUpgradeLegacyInvoice
	audits    []blobUpgradeLegacyAudit
	paths     []string
	payloads  [][]byte
	auditData contentaudit.Result
}

func openBlobUpgradeDatabase(t *testing.T, engine string) *gorm.DB {
	t.Helper()
	var dialector gorm.Dialector
	var kind common.DatabaseType
	switch engine {
	case "mysql":
		dsn := os.Getenv("TEST_MYSQL_DSN")
		if dsn == "" {
			t.Skip("TEST_MYSQL_DSN is not configured; MySQL verification was not run")
		}
		dialector, kind = mysql.Open(dsn), common.DatabaseTypeMySQL
	case "postgres":
		dsn := os.Getenv("TEST_POSTGRES_DSN")
		if dsn == "" {
			t.Skip("TEST_POSTGRES_DSN is not configured; PostgreSQL verification was not run")
		}
		dialector, kind = postgres.New(postgres.Config{
			DSN:                  dsn,
			PreferSimpleProtocol: true,
		}), common.DatabaseTypePostgreSQL
	default:
		dialector = sqlite.Open(filepath.Join(t.TempDir(), "blob-upgrade.db"))
		kind = common.DatabaseTypeSQLite
	}
	db, err := gorm.Open(dialector, &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = connection.Close() })
	versionQuery := "SELECT version()"
	if engine == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("Database: %s", version)

	// The fixed production table names require a dedicated empty test database.
	// Refuse an existing table instead of destroying another test's fixture.
	tables := []interface{}{&InvoiceApplicationItem{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}, &StoredBlob{}, &Option{}}
	for _, table := range tables {
		require.False(t, db.Migrator().HasTable(table), "blob upgrade matrix requires an empty, dedicated database")
	}
	t.Cleanup(func() {
		for _, table := range tables {
			assert.NoError(t, db.Migrator().DropTable(table))
		}
	})
	previousDB, previousType := DB, common.MainDatabaseType()
	DB = db
	common.SetMainDatabaseType(kind)
	initCol()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		initCol()
	})
	t.Setenv("LEGACY_DATA_DIR", t.TempDir())
	t.Setenv("CONTENT_AUDIT_DIR", "")
	t.Setenv("CRYPTO_SECRET", "blob-migration-test-secret-0123456789")
	t.Setenv("SESSION_SECRET", "")
	return db
}

func seedBlobUpgradeFixture(t *testing.T, db *gorm.DB, nullFileDetail bool) blobUpgradeFixture {
	t.Helper()
	require.NoError(t, db.AutoMigrate(&blobUpgradeLegacyTicket{}, &blobUpgradeLegacyInvoice{}, &blobUpgradeLegacyAudit{}, &Option{}))
	require.NoError(t, db.Create(&Option{Key: "ExistingDeploymentSetting", Value: "preserve-existing-value"}).Error)
	root := os.Getenv("LEGACY_DATA_DIR")
	now := time.Now().Unix()
	fixture := blobUpgradeFixture{
		ticket:  blobUpgradeLegacyTicket{TicketId: 102, MessageId: 103, UploaderId: 104, StorageName: "existing-image.png", FileName: "旧图片.png", MimeType: "image/png", Width: 1, Height: 1, CreatedAt: now - 60},
		invoice: blobUpgradeLegacyInvoice{UserId: 104, ApplicationMonth: "2026-11", InvoiceTitle: "旧发票", TaxpayerId: "tax-before-upgrade", Remark: "preserve remark", LegacyTotalAmount: 10000, TotalAmountMicros: 123456789, Currency: "CNY", Status: InvoiceApplicationStatusCompleted, PDFPath: "invoices/existing.pdf", PDFName: "旧发票.pdf", CreatedAt: now - 60, CompletedAt: now - 30, UpdatedAt: now - 30},
		audits: []blobUpgradeLegacyAudit{
			{Slot: 201, ID: "00000000-0000-4000-8000-000000000201", UserID: 104, CreatedAt: now, RequestID: "inline-record", TokenName: "existing-token", Model: "existing-model", Endpoint: "/v1/responses", Action: "replace", MatchCount: 1},
			{Slot: 202, ID: "00000000-0000-4000-8000-000000000202", UserID: 104, CreatedAt: now, RequestID: "file-record", TokenName: "existing-token", Model: "existing-model", Endpoint: "/v1/responses", Action: "replace", MatchCount: 1},
		},
		auditData: contentaudit.Result{Action: "replace", Count: 1, Matches: []contentaudit.Match{{RuleID: "old-rule", Original: "private-before-upgrade", Replacement: "redacted", Applied: true}}},
	}
	encoded, err := common.Marshal(fixture.auditData)
	require.NoError(t, err)
	inlineDetails, err := common.SealContentAudit(encoded, "hits:104:"+fixture.audits[0].ID)
	require.NoError(t, err)
	fileDetails, err := common.SealContentAudit(encoded, "hits:104:"+fixture.audits[1].ID)
	require.NoError(t, err)
	fixture.audits[0].EncryptedDetails = inlineDetails
	fixture.paths = []string{
		filepath.Join(root, "ticket-attachments", fixture.ticket.StorageName),
		filepath.Join(root, fixture.invoice.PDFPath),
		filepath.Join(root, "content-audit", "records", "104", fixture.audits[1].ID+".enc"),
	}
	fixture.payloads = [][]byte{[]byte("\x89PNG\r\n\x1a\nexisting-image\x00\xff"), []byte("%PDF-1.4\nexisting-invoice\n%%EOF"), []byte(inlineDetails), []byte(fileDetails)}
	for i, path := range fixture.paths {
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0700))
		payload := fixture.payloads[i]
		if i == 2 {
			payload = fixture.payloads[3]
		}
		require.NoError(t, os.WriteFile(path, payload, 0600))
	}
	fixture.ticket.Size = int64(len(fixture.payloads[0]))
	require.NoError(t, db.Create(&fixture.ticket).Error)
	require.NoError(t, db.Create(&fixture.invoice).Error)
	require.NoError(t, db.Create(&fixture.audits).Error)
	if nullFileDetail {
		require.NoError(t, db.Model(&blobUpgradeLegacyAudit{}).Where("slot = ?", fixture.audits[1].Slot).Update("encrypted_details", nil).Error)
	}
	return fixture
}

func verifyBlobUpgradeFixture(t *testing.T, db *gorm.DB, fixture blobUpgradeFixture) []string {
	t.Helper()
	var ticket TicketAttachment
	require.NoError(t, db.First(&ticket, fixture.ticket.Id).Error)
	assert.Equal(t, fixture.ticket.MessageId, ticket.MessageId)
	assert.Equal(t, fixture.ticket.TicketId, ticket.TicketId)
	assert.Equal(t, fixture.ticket.UploaderId, ticket.UploaderId)
	assert.Equal(t, fixture.ticket.FileName, ticket.FileName)
	assert.Equal(t, fixture.ticket.Size, ticket.Size)
	assert.Equal(t, fixture.ticket.CreatedAt, ticket.CreatedAt)
	var invoice InvoiceApplication
	require.NoError(t, db.First(&invoice, fixture.invoice.Id).Error)
	assert.Equal(t, fixture.invoice.UserId, invoice.UserId)
	assert.Equal(t, fixture.invoice.InvoiceTitle, invoice.InvoiceTitle)
	assert.Equal(t, fixture.invoice.TaxpayerId, invoice.TaxpayerId)
	assert.Equal(t, fixture.invoice.Remark, invoice.Remark)
	assert.Equal(t, fixture.invoice.LegacyTotalAmount, invoice.LegacyTotalAmount)
	assert.Equal(t, fixture.invoice.TotalAmountMicros, invoice.TotalAmountMicros)
	assert.Equal(t, fixture.invoice.Currency, invoice.Currency)
	assert.Equal(t, fixture.invoice.Status, invoice.Status)
	assert.Equal(t, fixture.invoice.PDFName, invoice.PDFName)
	assert.Equal(t, fixture.invoice.CreatedAt, invoice.CreatedAt)
	assert.Equal(t, fixture.invoice.CompletedAt, invoice.CompletedAt)
	assert.Equal(t, fixture.invoice.UpdatedAt, invoice.UpdatedAt)
	ids := []string{ticket.BlobID, invoice.PDFBlobID}
	for _, oldAudit := range fixture.audits {
		var audit ContentAuditRecord
		require.NoError(t, db.First(&audit, "slot = ?", oldAudit.Slot).Error)
		assert.Equal(t, oldAudit.ID, audit.ID)
		assert.Equal(t, oldAudit.UserID, audit.UserID)
		assert.Equal(t, oldAudit.CreatedAt, audit.CreatedAt)
		assert.Equal(t, oldAudit.RequestID, audit.RequestID)
		assert.Equal(t, oldAudit.TokenName, audit.TokenName)
		ids = append(ids, audit.DetailBlobID)
		details, err := GetContentAuditDetails(context.Background(), oldAudit.UserID, oldAudit.ID)
		require.NoError(t, err)
		assert.Equal(t, fixture.auditData, details)
	}
	for i, id := range ids {
		require.NotEmpty(t, id)
		blob, err := GetStoredBlob(db, id)
		require.NoError(t, err)
		assert.Equal(t, fixture.payloads[i], []byte(blob.Data))
		assert.Equal(t, int64(len(fixture.payloads[i])), blob.Size)
		hash := sha256.Sum256(fixture.payloads[i])
		assert.Equal(t, hex.EncodeToString(hash[:]), blob.SHA256)
	}
	var blobCount int64
	require.NoError(t, db.Model(&StoredBlob{}).Count(&blobCount).Error)
	assert.EqualValues(t, len(ids), blobCount)
	value, present, err := GetOptionValue("ExistingDeploymentSetting")
	require.NoError(t, err)
	assert.True(t, present)
	assert.Equal(t, "preserve-existing-value", value)
	assert.True(t, db.Migrator().HasIndex(&TicketAttachment{}, "idx_ticket_attachments_message_id"))
	assert.True(t, db.Migrator().HasIndex(&InvoiceApplication{}, "idx_user_invoice_month"))
	assert.True(t, db.Migrator().HasIndex(&ContentAuditRecord{}, "idx_content_audit_owner_time"))
	for _, path := range fixture.paths {
		assert.NoFileExists(t, path)
	}
	return ids
}

func TestLegacyBlobMigrationDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			t.Run("fresh_database", func(t *testing.T) {
				db := openBlobUpgradeDatabase(t, engine)
				for range 2 {
					require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
					require.NoError(t, migrateLegacyPersistentBlobs())
					require.NoError(t, dropLegacyPersistentFileColumns())
				}
				blob, err := CreateStoredBlob(db, StoredBlobKindInvoicePDF, "application/pdf", []byte("newly-created-payload"))
				require.NoError(t, err)
				loaded, err := GetStoredBlob(db, blob.ID)
				require.NoError(t, err)
				assert.Equal(t, []byte("newly-created-payload"), []byte(loaded.Data))
			})
			for _, nullDetail := range []bool{false, true} {
				t.Run(fmt.Sprintf("upgrade_file_detail_null_%t", nullDetail), func(t *testing.T) {
					db := openBlobUpgradeDatabase(t, engine)
					fixture := seedBlobUpgradeFixture(t, db, nullDetail)
					require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
					require.NoError(t, migrateLegacyPersistentBlobs())
					firstIDs := verifyBlobUpgradeFixture(t, db, fixture)
					// Resume after files were removed but before legacy columns were dropped.
					require.NoError(t, migrateLegacyPersistentBlobs())
					require.NoError(t, dropLegacyPersistentFileColumns())
					for range 2 {
						require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
						require.NoError(t, migrateLegacyPersistentBlobs())
						require.NoError(t, dropLegacyPersistentFileColumns())
						assert.Equal(t, firstIDs, verifyBlobUpgradeFixture(t, db, fixture))
					}
					for _, oldColumn := range []struct{ table, column string }{{"ticket_attachments", "storage_name"}, {"invoice_applications", "pdf_path"}, {"content_audit_records", "encrypted_details"}} {
						assert.False(t, db.Migrator().HasColumn(oldColumn.table, oldColumn.column))
					}
					// The retained unique indexes must still reject conflicting business identities.
					duplicateTicket := TicketAttachment{MessageId: fixture.ticket.MessageId, FileName: "duplicate.png", MimeType: "image/png"}
					assert.Error(t, db.Create(&duplicateTicket).Error)
					duplicateAudit := ContentAuditRecord{Slot: 999, ID: fixture.audits[0].ID}
					assert.Error(t, db.Create(&duplicateAudit).Error)
				})
			}
			t.Run("missing_source_resumes_without_losing_partial_progress", func(t *testing.T) {
				db := openBlobUpgradeDatabase(t, engine)
				fixture := seedBlobUpgradeFixture(t, db, false)
				require.NoError(t, os.Remove(fixture.paths[1]))
				require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
				require.Error(t, migrateLegacyPersistentBlobs())
				assert.FileExists(t, fixture.paths[0])
				assert.FileExists(t, fixture.paths[2])
				assert.True(t, db.Migrator().HasColumn(&blobUpgradeLegacyInvoice{}, "pdf_path"))
				var ticket TicketAttachment
				require.NoError(t, db.First(&ticket, fixture.ticket.Id).Error)
				require.NotEmpty(t, ticket.BlobID)
				committedID := ticket.BlobID
				require.NoError(t, os.WriteFile(fixture.paths[1], fixture.payloads[1], 0600))
				require.NoError(t, migrateLegacyPersistentBlobs())
				require.NoError(t, dropLegacyPersistentFileColumns())
				assert.Equal(t, committedID, verifyBlobUpgradeFixture(t, db, fixture)[0])
			})
			for _, missingReference := range []struct {
				table, column, key string
				id                 int
			}{
				{"ticket_attachments", "blob_id", "id", 0},
				{"invoice_applications", "pdf_blob_id", "id", 0},
				{"content_audit_records", "detail_blob_id", "slot", 202},
			} {
				t.Run("dangling_reference_"+missingReference.table, func(t *testing.T) {
					db := openBlobUpgradeDatabase(t, engine)
					fixture := seedBlobUpgradeFixture(t, db, false)
					require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
					id := missingReference.id
					if missingReference.table == "ticket_attachments" {
						id = fixture.ticket.Id
					} else if missingReference.table == "invoice_applications" {
						id = fixture.invoice.Id
					}
					require.NoError(t, db.Table(missingReference.table).Where(missingReference.key+" = ?", id).Update(missingReference.column, "00000000-0000-4000-8000-999999999999").Error)
					require.Error(t, migrateLegacyPersistentBlobs())
					for _, path := range fixture.paths {
						assert.FileExists(t, path, "a dangling reference must not authorize deleting the only old payload")
					}
					assert.True(t, db.Migrator().HasColumn(&blobUpgradeLegacyTicket{}, "storage_name"))
					assert.True(t, db.Migrator().HasColumn(&blobUpgradeLegacyInvoice{}, "pdf_path"))
					assert.True(t, db.Migrator().HasColumn(&blobUpgradeLegacyAudit{}, "encrypted_details"))
				})
			}
		})
	}
}
