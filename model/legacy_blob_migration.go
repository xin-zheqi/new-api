package model

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"gorm.io/gorm"
)

const (
	legacyTicketAttachmentMaxBytes = int64(5 * 1024 * 1024)
	legacyInvoicePDFMaxBytes       = int64(20 * 1024 * 1024)
	legacyAuditDetailsMaxBytes     = int64(20 * 1024 * 1024)
	legacyBlobMigrationBatchSize   = 100
)

type legacyFileCleanup struct {
	paths map[string]struct{}
}

func newLegacyFileCleanup() *legacyFileCleanup {
	return &legacyFileCleanup{paths: make(map[string]struct{})}
}

func (cleanup *legacyFileCleanup) add(path string) {
	if cleanup != nil && path != "" {
		cleanup.paths[path] = struct{}{}
	}
}

func (cleanup *legacyFileCleanup) remove() error {
	if cleanup == nil {
		return nil
	}
	for path := range cleanup.paths {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("remove migrated legacy file %s: %w", path, err)
		}
	}
	return nil
}

// The first database-backed storage release replaced three file-backed
// columns. These small migration-only records keep the old columns out of
// the runtime models while still allowing an existing installation to be
// upgraded without losing attachments, invoice PDFs, or audit details.
type legacyTicketAttachment struct {
	ID          int    `gorm:"column:id"`
	StorageName string `gorm:"column:storage_name"`
	BlobID      string `gorm:"column:blob_id"`
	MimeType    string `gorm:"column:mime_type"`
	Size        int64  `gorm:"column:size"`
}

func (legacyTicketAttachment) TableName() string { return "ticket_attachments" }

type legacyInvoiceApplication struct {
	ID      int    `gorm:"column:id"`
	PDFPath string `gorm:"column:pdf_path"`
	BlobID  string `gorm:"column:pdf_blob_id"`
}

func (legacyInvoiceApplication) TableName() string { return "invoice_applications" }

type legacyContentAuditRecord struct {
	Slot            int     `gorm:"column:slot"`
	ID              string  `gorm:"column:id"`
	UserID          int     `gorm:"column:user_id"`
	DetailBlobID    string  `gorm:"column:detail_blob_id"`
	EncryptedDetail *string `gorm:"column:encrypted_details"`
}

func (legacyContentAuditRecord) TableName() string { return "content_audit_records" }

// migrateLegacyPersistentBlobs must run after the new blob columns/table are
// created and before the old file-backed columns are dropped. It is retryable:
// every row is updated conditionally, and each blob plus its reference is
// written in one database transaction.
func migrateLegacyPersistentBlobs() error {
	if DB == nil {
		return errors.New("database is not initialized")
	}
	cleanup := newLegacyFileCleanup()
	if err := migrateLegacyTicketAttachments(cleanup); err != nil {
		return err
	}
	if err := migrateLegacyInvoicePDFs(cleanup); err != nil {
		return err
	}
	if err := migrateLegacyContentAuditDetails(cleanup); err != nil {
		return err
	}
	return cleanup.remove()
}

func migrateLegacyTicketAttachments(cleanup *legacyFileCleanup) error {
	hasColumn, err := databaseHasColumn(&TicketAttachment{}, "storage_name")
	if err != nil {
		return err
	}
	if !hasColumn {
		return nil
	}
	var rows []legacyTicketAttachment
	if err := DB.Select("id, storage_name, blob_id, mime_type, size").
		Where("storage_name IS NOT NULL AND storage_name <> ''").
		Order("id ASC").Find(&rows).Error; err != nil {
		return fmt.Errorf("read legacy ticket attachments: %w", err)
	}
	for _, row := range rows {
		mimeType := strings.TrimSpace(row.MimeType)
		if mimeType == "" {
			mimeType = "application/octet-stream"
		}
		path, findErr := findLegacyFile(row.StorageName, "ticket-attachments", false)
		var data []byte
		if findErr == nil {
			data, err = readLegacyBlobFile(path, legacyTicketAttachmentMaxBytes)
			if err != nil {
				return fmt.Errorf("read legacy ticket attachment %d: %w", row.ID, err)
			}
			if int64(len(data)) != row.Size {
				return fmt.Errorf("legacy ticket attachment %d does not match its recorded size", row.ID)
			}
		}
		if strings.TrimSpace(row.BlobID) != "" {
			blob, err := validateLegacyStoredBlob(row.BlobID, StoredBlobKindTicketImage, mimeType, legacyTicketAttachmentMaxBytes, data)
			if err != nil {
				return fmt.Errorf("validate migrated ticket attachment %d: %w", row.ID, err)
			}
			if blob.Size != row.Size {
				return fmt.Errorf("migrated ticket attachment %d does not match its recorded size", row.ID)
			}
			cleanup.add(path)
			continue
		}
		if findErr != nil {
			return fmt.Errorf("legacy ticket attachment %d cannot be migrated: %w", row.ID, findErr)
		}
		if err := DB.Transaction(func(tx *gorm.DB) error {
			blob, err := CreateStoredBlob(tx, StoredBlobKindTicketImage, mimeType, data)
			if err != nil {
				return err
			}
			result := tx.Model(&legacyTicketAttachment{}).
				Where("id = ? AND storage_name = ? AND (blob_id IS NULL OR blob_id = '')", row.ID, row.StorageName).
				Update("blob_id", blob.ID)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return errors.New("ticket attachment changed during migration; retry after stopping other writers")
			}
			return nil
		}); err != nil {
			return fmt.Errorf("migrate legacy ticket attachment %d: %w", row.ID, err)
		}
		cleanup.add(path)
	}
	return nil
}

func migrateLegacyInvoicePDFs(cleanup *legacyFileCleanup) error {
	hasColumn, err := databaseHasColumn(&InvoiceApplication{}, "pdf_path")
	if err != nil {
		return err
	}
	if !hasColumn {
		return nil
	}
	var rows []legacyInvoiceApplication
	if err := DB.Select("id, pdf_path, pdf_blob_id").
		Where("pdf_path IS NOT NULL AND pdf_path <> ''").
		Order("id ASC").Find(&rows).Error; err != nil {
		return fmt.Errorf("read legacy invoice PDFs: %w", err)
	}
	for _, row := range rows {
		path, findErr := findLegacyFile(row.PDFPath, "invoices", true)
		var data []byte
		if findErr == nil {
			data, err = readLegacyBlobFile(path, legacyInvoicePDFMaxBytes)
			if err != nil {
				return fmt.Errorf("read legacy invoice PDF %d: %w", row.ID, err)
			}
		}
		if strings.TrimSpace(row.BlobID) != "" {
			if _, err := validateLegacyStoredBlob(row.BlobID, StoredBlobKindInvoicePDF, "application/pdf", legacyInvoicePDFMaxBytes, data); err != nil {
				return fmt.Errorf("validate migrated invoice PDF %d: %w", row.ID, err)
			}
			cleanup.add(path)
			continue
		}
		if findErr != nil {
			return fmt.Errorf("legacy invoice PDF %d cannot be migrated: %w", row.ID, findErr)
		}
		if err := DB.Transaction(func(tx *gorm.DB) error {
			blob, err := CreateStoredBlob(tx, StoredBlobKindInvoicePDF, "application/pdf", data)
			if err != nil {
				return err
			}
			result := tx.Model(&legacyInvoiceApplication{}).
				Where("id = ? AND pdf_path = ? AND (pdf_blob_id IS NULL OR pdf_blob_id = '')", row.ID, row.PDFPath).
				Update("pdf_blob_id", blob.ID)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return errors.New("invoice PDF changed during migration; retry after stopping other writers")
			}
			return nil
		}); err != nil {
			return fmt.Errorf("migrate legacy invoice PDF %d: %w", row.ID, err)
		}
		cleanup.add(path)
	}
	return nil
}

func migrateLegacyContentAuditDetails(cleanup *legacyFileCleanup) error {
	hasLegacyColumn, err := databaseHasColumn(&ContentAuditRecord{}, "encrypted_details")
	if err != nil {
		return err
	}
	hasBlobColumn, err := databaseHasColumn(&ContentAuditRecord{}, "detail_blob_id")
	if err != nil {
		return err
	}
	if !hasBlobColumn {
		return errors.New("content audit blob reference column is missing")
	}
	// Keep only a bounded page of identifiers in memory. Loading inline
	// ciphertext one row at a time avoids allocating the whole audit history.
	lastSlot, hasCursor := 0, false
	for {
		query := DB.Table("content_audit_records").Order("slot ASC").Limit(legacyBlobMigrationBatchSize)
		if !hasLegacyColumn {
			query = query.Where("detail_blob_id IS NULL OR detail_blob_id = ''")
		}
		if hasCursor {
			query = query.Where("slot > ?", lastSlot)
		}
		var slots []int
		if err := query.Pluck("slot", &slots).Error; err != nil {
			return fmt.Errorf("read legacy content audit slots: %w", err)
		}
		if len(slots) == 0 {
			return nil
		}
		for _, slot := range slots {
			query := DB.Table("content_audit_records").Select("slot, id, user_id, detail_blob_id")
			if hasLegacyColumn {
				// Revisit committed rows so a restart can remove their source files.
				query = query.Select("slot, id, user_id, detail_blob_id, encrypted_details")
			}
			var row legacyContentAuditRecord
			if err := query.Where("slot = ?", slot).Take(&row).Error; err != nil {
				return fmt.Errorf("read legacy content audit detail at slot %d: %w", slot, err)
			}
			var payload []byte
			if row.EncryptedDetail != nil && *row.EncryptedDetail != "" {
				payload = []byte(*row.EncryptedDetail)
			}
			path, findErr := findLegacyAuditFile(row.UserID, row.ID)
			if findErr == nil {
				data, readErr := readLegacyBlobFile(path, legacyAuditDetailsMaxBytes)
				if readErr != nil {
					return fmt.Errorf("read legacy content audit detail %s: %w", row.ID, readErr)
				}
				if payload != nil && !bytes.Equal(payload, data) {
					return fmt.Errorf("legacy content audit detail %s differs between database and file", row.ID)
				}
				payload = data
			}
			if int64(len(payload)) > legacyAuditDetailsMaxBytes {
				return fmt.Errorf("legacy content audit detail %s exceeds the supported 20 MiB size limit", row.ID)
			}
			if strings.TrimSpace(row.DetailBlobID) != "" {
				if _, err := validateLegacyStoredBlob(row.DetailBlobID, StoredBlobKindAuditDetails, "application/octet-stream", legacyAuditDetailsMaxBytes, payload); err != nil {
					return fmt.Errorf("validate migrated content audit detail %s: %w", row.ID, err)
				}
				cleanup.add(path)
				continue
			}
			if len(payload) == 0 {
				return fmt.Errorf("legacy content audit detail %s cannot be migrated: %w", row.ID, findErr)
			}
			if err := DB.Transaction(func(tx *gorm.DB) error {
				blob, err := CreateStoredBlob(tx, StoredBlobKindAuditDetails, "application/octet-stream", payload)
				if err != nil {
					return err
				}
				where := tx.Model(&legacyContentAuditRecord{}).
					Where("slot = ? AND id = ? AND user_id = ? AND (detail_blob_id IS NULL OR detail_blob_id = '')", row.Slot, row.ID, row.UserID)
				if hasLegacyColumn {
					if row.EncryptedDetail == nil {
						where = where.Where("encrypted_details IS NULL")
					} else {
						where = where.Where("encrypted_details = ?", *row.EncryptedDetail)
					}
				}
				result := where.Update("detail_blob_id", blob.ID)
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected != 1 {
					return errors.New("content audit detail changed during migration; retry after stopping other writers")
				}
				return nil
			}); err != nil {
				return fmt.Errorf("migrate legacy content audit detail %s: %w", row.ID, err)
			}
			cleanup.add(path)
		}
		lastSlot, hasCursor = slots[len(slots)-1], true
	}
}

// A nonempty reference alone is not proof that deleting the legacy source is
// safe: interrupted restores can leave references without their blob payloads.
func validateLegacyStoredBlob(id, kind, mimeType string, maxBytes int64, source []byte) (*StoredBlob, error) {
	blob, err := GetStoredBlob(DB, id)
	if err != nil {
		return nil, err
	}
	if blob.Kind != kind || blob.MimeType != mimeType || blob.Size <= 0 || blob.Size > maxBytes || blob.Size != int64(len(blob.Data)) {
		return nil, errors.New("migrated blob metadata or payload is invalid")
	}
	hash := sha256.Sum256(blob.Data)
	if blob.SHA256 != hex.EncodeToString(hash[:]) {
		return nil, errors.New("migrated blob checksum is invalid")
	}
	if source != nil && !bytes.Equal(blob.Data, source) {
		return nil, errors.New("migrated blob differs from its legacy source")
	}
	return blob, nil
}

func readLegacyBlobFile(path string, maxBytes int64) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("legacy file size must be between 1 and %d bytes", maxBytes)
	}
	return data, nil
}

func legacyDataRoots() []string {
	roots := make([]string, 0, 4)
	add := func(root string) {
		if strings.TrimSpace(root) == "" {
			return
		}
		absolute, err := filepath.Abs(root)
		if err != nil {
			return
		}
		for _, existing := range roots {
			if existing == absolute {
				return
			}
		}
		roots = append(roots, absolute)
	}
	add(os.Getenv("LEGACY_DATA_DIR"))
	if workingDir, err := os.Getwd(); err == nil {
		add(workingDir)
	}
	add("/data")
	return roots
}

func findLegacyFile(value, directory string, requirePDF bool) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", errors.New("empty legacy path")
	}
	for _, root := range legacyDataRoots() {
		candidate := value
		if !filepath.IsAbs(candidate) {
			if filepath.Base(candidate) == candidate {
				candidate = filepath.Join(root, directory, candidate)
			} else {
				candidate = filepath.Join(root, candidate)
			}
		}
		path, err := secureLegacyPath(candidate, filepath.Join(root, directory))
		if err != nil {
			continue
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if requirePDF && !strings.EqualFold(filepath.Ext(path), ".pdf") {
			continue
		}
		return path, nil
	}
	return "", fmt.Errorf("legacy file %q was not found under %s", value, directory)
}

func secureLegacyPath(candidate, root string) (string, error) {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	candidateAbs, err := filepath.Abs(candidate)
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(rootAbs, candidateAbs)
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return "", errors.New("legacy path escapes storage directory")
	}
	resolvedRoot, err := filepath.EvalSymlinks(rootAbs)
	if err != nil {
		return "", err
	}
	resolvedPath, err := filepath.EvalSymlinks(candidateAbs)
	if err != nil {
		return "", err
	}
	resolvedRelative, err := filepath.Rel(resolvedRoot, resolvedPath)
	if err != nil || resolvedRelative == ".." || strings.HasPrefix(resolvedRelative, ".."+string(filepath.Separator)) {
		return "", errors.New("legacy symbolic link escapes storage directory")
	}
	return resolvedPath, nil
}

func findLegacyAuditFile(userID int, id string) (string, error) {
	if userID <= 0 || id == "" {
		return "", errors.New("invalid content audit identity")
	}
	for _, root := range legacyDataRoots() {
		candidates := []string{
			filepath.Join(root, "content-audit", "records", strconv.Itoa(userID), id+".enc"),
		}
		if configured := strings.TrimSpace(os.Getenv("CONTENT_AUDIT_DIR")); configured != "" {
			candidates = append(candidates, filepath.Join(configured, "records", strconv.Itoa(userID), id+".enc"))
		}
		for _, candidate := range candidates {
			path, err := secureLegacyPath(candidate, filepath.Dir(filepath.Dir(filepath.Dir(candidate))))
			if err != nil {
				continue
			}
			info, err := os.Stat(path)
			if err == nil && info.Mode().IsRegular() {
				return path, nil
			}
		}
	}
	return "", fmt.Errorf("legacy content audit file %q was not found", id)
}
