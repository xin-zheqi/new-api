package model

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Moving files into SQL must preserve the existing upload limits, including
// payloads larger than the default packet limit on some MySQL installations.
func TestStoredBlobUploadLimitsDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db := openBlobUpgradeDatabase(t, engine)
			require.NoError(t, db.AutoMigrate(&StoredBlob{}))
			if engine == "mysql" {
				var packetLimit int64
				require.NoError(t, db.Raw("SELECT @@max_allowed_packet").Scan(&packetLimit).Error)
				t.Logf("MySQL max_allowed_packet: %d bytes", packetLimit)
			}
			for _, item := range []struct {
				name, kind, mimeType string
				size                 int
			}{
				{"image_5_MiB", StoredBlobKindTicketImage, "image/png", 5 * 1024 * 1024},
				{"pdf_20_MiB", StoredBlobKindInvoicePDF, "application/pdf", 20 * 1024 * 1024},
			} {
				t.Run(item.name, func(t *testing.T) {
					payload := bytes.Repeat([]byte{0, 39, 92, 255}, item.size/4)
					hash := sha256.Sum256(payload)
					blob, err := CreateStoredBlob(db, item.kind, item.mimeType, payload)
					require.NoError(t, err)
					loaded, err := GetStoredBlob(db, blob.ID)
					require.NoError(t, err)
					assert.Equal(t, item.kind, loaded.Kind)
					assert.Equal(t, item.mimeType, loaded.MimeType)
					assert.Equal(t, int64(item.size), loaded.Size)
					assert.Equal(t, hex.EncodeToString(hash[:]), loaded.SHA256)
					assert.True(t, bytes.Equal(payload, loaded.Data), "full upload payload must survive the SQL round trip")
					require.NoError(t, DeleteStoredBlobs(db, []string{blob.ID}))
				})
			}
		})
	}
}
