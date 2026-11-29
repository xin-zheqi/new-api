package model

import (
	"fmt"
	"strings"

	"gorm.io/gorm"
)

// VerifyPersistentBlobSchema prevents a replica from accepting requests against
// the old file-backed schema or while the master is still migrating its files.
// The legacy columns are removed only after the payloads have been migrated.
func VerifyPersistentBlobSchema(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("persistent blob storage is not ready: database is not initialized; upgrade the master before starting a slave")
	}
	tables := []struct {
		model    interface{}
		name     string
		required []string
		legacy   string
	}{
		{&StoredBlob{}, "stored_blobs", []string{"id", "kind", "mime_type", "size", "sha256", "data", "created_at"}, ""},
		{&TicketAttachment{}, "ticket_attachments", []string{"blob_id"}, "storage_name"},
		{&InvoiceApplication{}, "invoice_applications", []string{"pdf_blob_id"}, "pdf_path"},
		{&ContentAuditRecord{}, "content_audit_records", []string{"detail_blob_id"}, "encrypted_details"},
	}
	for _, table := range tables {
		columns, err := db.Migrator().ColumnTypes(table.model)
		if err != nil {
			return fmt.Errorf("persistent blob storage is not ready: cannot inspect %s; upgrade the master before starting a slave: %w", table.name, err)
		}
		present := make(map[string]bool, len(columns))
		for _, column := range columns {
			present[strings.ToLower(column.Name())] = true
		}
		for _, required := range table.required {
			if !present[required] {
				return fmt.Errorf("persistent blob storage is not ready: %s.%s is missing; upgrade the master before starting a slave", table.name, required)
			}
		}
		if table.legacy != "" && present[table.legacy] {
			return fmt.Errorf("persistent blob storage migration is not complete: %s.%s still exists; finish upgrading the master before starting a slave", table.name, table.legacy)
		}
	}
	return nil
}
