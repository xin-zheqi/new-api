package model

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/contentaudit"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// These tables intentionally use the main DB, not the general log pipeline.
// Generic log/admin APIs never receive the private rules or match details.
type ContentAuditPolicy struct {
	UserID         int    `gorm:"primaryKey;autoIncrement:false" json:"-"`
	Enabled        bool   `json:"enabled"`
	EncryptedRules string `gorm:"type:text" json:"-"`
}

type ContentAuditSequence struct {
	ID       int `gorm:"primaryKey;autoIncrement:false"`
	NextSlot int
}

type ContentAuditRecord struct {
	Slot         int    `gorm:"primaryKey;autoIncrement:false" json:"-"`
	ID           string `gorm:"size:36;uniqueIndex" json:"id"`
	UserID       int    `gorm:"index:idx_content_audit_owner_time,priority:1" json:"-"`
	CreatedAt    int64  `gorm:"index;index:idx_content_audit_owner_time,priority:2" json:"created_at"`
	RequestID    string `gorm:"size:128" json:"request_id"`
	TokenName    string `gorm:"size:255" json:"token_name"`
	Model        string `gorm:"size:255" json:"model"`
	Endpoint     string `gorm:"size:255" json:"endpoint"`
	Action       string `gorm:"size:16" json:"action"`
	MatchCount   int    `json:"match_count"`
	DetailBlobID string `gorm:"size:36;index" json:"-"`
}

func GetContentAuditPolicy(ctx context.Context, userID int) (ContentAuditPolicy, error) {
	var policy ContentAuditPolicy
	err := DB.WithContext(ctx).Where("user_id = ?", userID).First(&policy).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ContentAuditPolicy{UserID: userID}, nil
	}
	return policy, err
}

func DecodeContentAuditPolicy(row ContentAuditPolicy) (contentaudit.Policy, error) {
	policy := contentaudit.Policy{Enabled: row.Enabled, Rules: []contentaudit.Rule{}}
	if row.EncryptedRules == "" {
		return policy, nil
	}
	data, err := common.OpenContentAudit(row.EncryptedRules, fmt.Sprintf("rules:%d", row.UserID))
	if err != nil {
		return policy, err
	}
	err = common.Unmarshal(data, &policy.Rules)
	return policy, err
}

func SaveContentAuditPolicy(ctx context.Context, userID int, policy contentaudit.Policy) error {
	if userID <= 0 {
		return errors.New("invalid user")
	}
	if _, err := contentaudit.Compile(policy); err != nil {
		return err
	}
	data, err := common.Marshal(policy.Rules)
	if err != nil {
		return err
	}
	sealed, err := common.SealContentAudit(data, fmt.Sprintf("rules:%d", userID))
	if err != nil {
		return err
	}
	row := ContentAuditPolicy{UserID: userID, Enabled: policy.Enabled, EncryptedRules: sealed}
	rdb := common.RDB
	if !common.RedisEnabled {
		rdb = nil
	}
	key := contentAuditPolicyCacheKey(userID)
	if rdb != nil {
		cacheCtx, cancel := context.WithTimeout(ctx, contentAuditCacheTimeout)
		// Do not expire this barrier while SQL may still be running. A writer
		// crash only disables this user's optimization until their next save.
		err = rdb.Set(cacheCtx, key, "updating", 0).Err()
		cancel()
		if err != nil {
			return errors.New("audit rules were not saved: cache invalidation is unavailable; please retry")
		}
	}
	err = DB.WithContext(ctx).Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "user_id"}}, DoUpdates: clause.AssignmentColumns([]string{"enabled", "encrypted_rules"})}).Create(&row).Error
	if rdb != nil {
		// Always delete, even after failed SQL or an overlapping save. A CAS
		// delete could leave a stale reader's new marker behind. Cleanup must
		// also run when the caller cancels its request.
		cacheCtx, cancel := context.WithTimeout(context.Background(), contentAuditCacheTimeout)
		cacheErr := rdb.Del(cacheCtx, key).Err()
		cancel()
		if cacheErr != nil {
			common.SysError(fmt.Sprintf("content audit policy cache invalidation failed: user_id=%d", userID))
			if err == nil {
				return errors.New("audit rules were saved, but cache invalidation could not be confirmed; please retry saving the rules")
			}
		}
	}
	return err
}

func InsertContentAuditRecord(ctx context.Context, row ContentAuditRecord, details contentaudit.Result) error {
	// Time-ordered IDs keep newest hits ahead of older rows within the same second.
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}
	row.ID = id.String()
	data, err := common.Marshal(details)
	if err != nil {
		return err
	}
	encryptedDetails, err := common.SealContentAudit(data, fmt.Sprintf("hits:%d:%s", row.UserID, row.ID))
	if err != nil {
		return err
	}
	// The sequence lock allocates a unique slot across instances. Slots are no
	// longer wrapped or globally capped; retention cleanup is the only lifetime
	// policy for audit records.
	if err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sequence := ContentAuditSequence{ID: 1}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&sequence).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).First(&sequence, 1).Error; err != nil {
			return err
		}
		// Databases upgraded from the old wrapped ring may still have a
		// sequence value below the largest persisted slot. Advance it before
		// allocation so removing the global cap cannot overwrite old records.
		var maxSlot int
		if err := tx.Model(&ContentAuditRecord{}).Select("COALESCE(MAX(slot), 0)").Scan(&maxSlot).Error; err != nil {
			return err
		}
		if sequence.NextSlot < maxSlot {
			sequence.NextSlot = maxSlot
		}
		row.Slot = sequence.NextSlot + 1
		if err := tx.Model(&ContentAuditSequence{}).Where("id = ?", 1).Update("next_slot", row.Slot).Error; err != nil {
			return err
		}
		blob, err := CreateStoredBlob(tx, StoredBlobKindAuditDetails, "application/octet-stream", []byte(encryptedDetails))
		if err != nil {
			return err
		}
		row.DetailBlobID = blob.ID
		// A legacy wrapped sequence may reuse an existing slot. Capture the
		// previous payload reference so the upsert replaces it atomically and
		// the old blob can be reclaimed after the row is updated.
		var previous ContentAuditRecord
		previousErr := tx.Select("detail_blob_id").Where("slot = ?", row.Slot).First(&previous).Error
		if previousErr != nil && !errors.Is(previousErr, gorm.ErrRecordNotFound) {
			return previousErr
		}
		// UpdateAll omits GORM creation timestamps on conflict. A reused slot
		// must receive the new hit's time, otherwise a fresh hit can expire.
		columns := []string{"id", "user_id", "created_at", "request_id", "token_name", "model", "endpoint", "action", "match_count", "detail_blob_id"}
		if err := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "slot"}}, DoUpdates: clause.AssignmentColumns(columns)}).Create(&row).Error; err != nil {
			return err
		}
		if previous.DetailBlobID != "" && previous.DetailBlobID != row.DetailBlobID {
			if err := DeleteStoredBlobs(tx, []string{previous.DetailBlobID}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	return nil
}

type ContentAuditFilter struct {
	Start, End      int64
	Action, Keyword string
	Page, PageSize  int
}

const contentAuditDeleteBatchSize = 256

// deleteContentAuditRecordsByQuery removes audit rows and their associated
// database blobs in bounded batches. The metadata stays searchable in SQL,
// while large match payloads never need to be loaded into one unbounded slice
// during a bulk delete.
func deleteContentAuditRecordsByQuery(ctx context.Context, query *gorm.DB) error {
	for {
		var rows []ContentAuditRecord
		if err := query.Session(&gorm.Session{}).
			Select("slot, id, user_id, detail_blob_id").
			Order("slot ASC").Limit(contentAuditDeleteBatchSize).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		slots := make([]int, len(rows))
		for i := range rows {
			slots[i] = rows[i].Slot
		}
		blobIDs := make([]string, 0, len(rows))
		for _, row := range rows {
			if row.DetailBlobID != "" {
				blobIDs = append(blobIDs, row.DetailBlobID)
			}
		}
		if err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := tx.Where("slot IN ?", slots).Delete(&ContentAuditRecord{}).Error; err != nil {
				return err
			}
			return DeleteStoredBlobs(tx, blobIDs)
		}); err != nil {
			return err
		}
	}
}

func ListContentAuditRecords(ctx context.Context, userID int, filter ContentAuditFilter) ([]ContentAuditRecord, int64, error) {
	rows := []ContentAuditRecord{}
	tx := DB.WithContext(ctx).Model(&ContentAuditRecord{}).Where("user_id = ? AND created_at >= ?", userID, time.Now().Add(-time.Duration(common.GetContentAuditSettings().RetentionDays)*24*time.Hour).Unix())
	if filter.Start > 0 {
		tx = tx.Where("created_at >= ?", filter.Start)
	}
	if filter.End > 0 {
		tx = tx.Where("created_at <= ?", filter.End)
	}
	if filter.Action != "" {
		tx = tx.Where("action = ?", filter.Action)
	}
	if filter.Keyword != "" {
		pattern := tokenUsageNameLikePattern(filter.Keyword)
		tx = tx.Where("(request_id LIKE ? ESCAPE '!' OR token_name LIKE ? ESCAPE '!' OR model LIKE ? ESCAPE '!')", pattern, pattern, pattern)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := tx.Order("created_at DESC, id DESC").Offset((filter.Page - 1) * filter.PageSize).Limit(filter.PageSize).Find(&rows).Error
	return rows, total, err
}

func GetContentAuditDetails(ctx context.Context, userID int, id string) (contentaudit.Result, error) {
	var row ContentAuditRecord
	var result contentaudit.Result
	cutoff := time.Now().Add(-time.Duration(common.GetContentAuditSettings().RetentionDays) * 24 * time.Hour).Unix()
	if err := DB.WithContext(ctx).Where("id = ? AND user_id = ? AND created_at >= ?", id, userID, cutoff).First(&row).Error; err != nil {
		return result, err
	}
	if row.DetailBlobID == "" {
		return result, errors.New("content audit detail is unavailable")
	}
	blob, err := GetStoredBlob(DB.WithContext(ctx), row.DetailBlobID)
	if err != nil || blob.Kind != StoredBlobKindAuditDetails || blob.MimeType != "application/octet-stream" || blob.Size <= 0 || int64(len(blob.Data)) != blob.Size {
		if err == nil {
			err = errors.New("content audit detail blob is invalid")
		}
		return result, err
	}
	data, err := common.OpenContentAudit(string(blob.Data), fmt.Sprintf("hits:%d:%s", userID, id))
	if err != nil {
		return result, err
	}
	err = common.Unmarshal(data, &result)
	return result, err
}

func DeleteContentAuditRecords(ctx context.Context, userID int, id string) error {
	tx := DB.WithContext(ctx).Where("user_id = ?", userID)
	if id != "" {
		tx = tx.Where("id = ?", id)
	}
	return deleteContentAuditRecordsByQuery(ctx, tx) // No DeletedAt: physical DELETE, not soft deletion.
}

func PurgeExpiredContentAuditRecords(ctx context.Context, now time.Time) error {
	cutoff := now.Add(-time.Duration(common.GetContentAuditSettings().RetentionDays) * 24 * time.Hour).Unix()
	return deleteContentAuditRecordsByQuery(ctx, DB.WithContext(ctx).Where("created_at < ?", cutoff))
}
