package model

import (
	"crypto/sha256"
	"database/sql/driver"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

// BlobData is stored as binary data in the database. Keeping the payload
// binary avoids the 33% size increase that Base64 would introduce and lets
// each supported database use its native large-value type.
type BlobData []byte

const (
	StoredBlobKindTicketImage  = "ticket_image"
	StoredBlobKindInvoicePDF   = "invoice_pdf"
	StoredBlobKindAuditDetails = "content_audit_detail"
)

func (BlobData) GormDBDataType(db *gorm.DB, _ *schema.Field) string {
	switch db.Dialector.Name() {
	case string(common.DatabaseTypeMySQL):
		return "longblob"
	case string(common.DatabaseTypePostgreSQL):
		return "bytea"
	default:
		return "blob"
	}
}

func (data BlobData) Value() (driver.Value, error) {
	if data == nil {
		return nil, nil
	}
	return []byte(data), nil
}

func (data *BlobData) Scan(value interface{}) error {
	switch value := value.(type) {
	case nil:
		*data = nil
		return nil
	case []byte:
		*data = append((*data)[:0], value...)
		return nil
	case string:
		*data = append((*data)[:0], value...)
		return nil
	default:
		return fmt.Errorf("cannot scan blob data from %T", value)
	}
}

type StoredBlob struct {
	ID        string   `gorm:"primaryKey;size:36" json:"id"`
	Kind      string   `gorm:"size:32;not null;index" json:"kind"`
	MimeType  string   `gorm:"size:128;not null" json:"mime_type"`
	Size      int64    `gorm:"not null" json:"size"`
	SHA256    string   `gorm:"size:64;not null;index" json:"sha256"`
	Data      BlobData `gorm:"not null" json:"-"`
	CreatedAt int64    `gorm:"not null;index" json:"created_at"`
}

func CreateStoredBlob(db *gorm.DB, kind, mimeType string, data []byte) (*StoredBlob, error) {
	if db == nil {
		db = DB
	}
	if db == nil {
		return nil, errors.New("database is not initialized")
	}
	if len(data) == 0 {
		return nil, errors.New("blob data is empty")
	}
	if kind == "" || mimeType == "" {
		return nil, errors.New("blob kind and MIME type are required")
	}
	hash := sha256.Sum256(data)
	blob := &StoredBlob{
		ID:        uuid.NewString(),
		Kind:      kind,
		MimeType:  mimeType,
		Size:      int64(len(data)),
		SHA256:    hex.EncodeToString(hash[:]),
		Data:      BlobData(append([]byte(nil), data...)),
		CreatedAt: time.Now().Unix(),
	}
	if err := db.Create(blob).Error; err != nil {
		return nil, err
	}
	return blob, nil
}

func GetStoredBlob(db *gorm.DB, id string) (*StoredBlob, error) {
	if db == nil {
		db = DB
	}
	if db == nil || id == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var blob StoredBlob
	if err := db.Where("id = ?", id).First(&blob).Error; err != nil {
		return nil, err
	}
	return &blob, nil
}

func DeleteStoredBlobs(db *gorm.DB, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	if db == nil {
		db = DB
	}
	if db == nil {
		return errors.New("database is not initialized")
	}
	return db.Where("id IN ?", ids).Delete(&StoredBlob{}).Error
}
