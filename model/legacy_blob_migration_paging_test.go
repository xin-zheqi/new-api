package model

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLegacyAuditBlobMigrationAcrossPages(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db := openBlobUpgradeDatabase(t, engine)
			require.NoError(t, db.AutoMigrate(&blobUpgradeLegacyAudit{}))
			require.NoError(t, db.AutoMigrate(&StoredBlob{}, &TicketAttachment{}, &InvoiceApplication{}, &ContentAuditRecord{}))
			// Sparse slots include zero, a complete second page, and a partial
			// final page. The missing file is just after the first page boundary.
			const recordCount = 203
			const missingIndex = 101
			rows := make([]blobUpgradeLegacyAudit, recordCount)
			payloads := make([][]byte, recordCount)
			files := make(map[int]string)
			for i := range rows {
				rows[i] = blobUpgradeLegacyAudit{Slot: i * 2, ID: fmt.Sprintf("paged-audit-%03d", i), UserID: 104}
				sealed, err := common.SealContentAudit([]byte(fmt.Sprintf("audit detail %d", i)), "hits:104:"+rows[i].ID)
				require.NoError(t, err)
				payloads[i] = []byte(sealed)
				rows[i].EncryptedDetails = sealed
				if i == 0 || i == 100 || i == missingIndex || i == recordCount-1 {
					rows[i].EncryptedDetails = ""
					path := filepath.Join(os.Getenv("LEGACY_DATA_DIR"), "content-audit", "records", "104", rows[i].ID+".enc")
					files[i] = path
					require.NoError(t, os.MkdirAll(filepath.Dir(path), 0700))
					if i != missingIndex {
						require.NoError(t, os.WriteFile(path, payloads[i], 0600))
					}
				}
			}
			require.NoError(t, db.CreateInBatches(&rows, 25).Error)
			require.ErrorContains(t, migrateLegacyPersistentBlobs(), rows[missingIndex].ID)
			var committed []ContentAuditRecord
			require.NoError(t, db.Where("detail_blob_id <> ''").Order("slot ASC").Find(&committed).Error)
			require.Len(t, committed, missingIndex)
			assert.Zero(t, committed[0].Slot, "slot zero must not be skipped by the first cursor")
			for i, path := range files {
				if i != missingIndex {
					assert.FileExists(t, path, "failed migration must retain every original file")
				}
			}
			require.NoError(t, os.WriteFile(files[missingIndex], payloads[missingIndex], 0600))
			require.NoError(t, migrateLegacyPersistentBlobs())
			var migrated []ContentAuditRecord
			require.NoError(t, db.Order("slot ASC").Find(&migrated).Error)
			require.Len(t, migrated, recordCount)
			for i, row := range migrated {
				assert.Equal(t, rows[i].Slot, row.Slot)
				assert.Equal(t, rows[i].ID, row.ID)
				if i < len(committed) {
					assert.Equal(t, committed[i].DetailBlobID, row.DetailBlobID, "retry must reuse committed blobs")
				}
				blob, err := GetStoredBlob(db, row.DetailBlobID)
				require.NoError(t, err)
				assert.Equal(t, payloads[i], []byte(blob.Data))
				plain, err := common.OpenContentAudit(string(blob.Data), "hits:104:"+row.ID)
				require.NoError(t, err)
				assert.Equal(t, fmt.Sprintf("audit detail %d", i), string(plain))
			}
			for _, path := range files {
				assert.NoFileExists(t, path)
			}
			require.NoError(t, migrateLegacyPersistentBlobs(), "retry after source deletion must validate existing blobs")
			require.NoError(t, dropLegacyPersistentFileColumns())
			require.NoError(t, migrateLegacyPersistentBlobs())
			var blobCount int64
			require.NoError(t, db.Model(&StoredBlob{}).Count(&blobCount).Error)
			assert.EqualValues(t, recordCount, blobCount)
		})
	}
}
