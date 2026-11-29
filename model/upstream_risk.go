package model

import (
	"context"
	"errors"

	"gorm.io/gorm"
)

// UpstreamRiskRecord keeps searchable metadata separate from the compressed
// diagnostic payload. It uses the main database so every instance sees the same
// records, including deployments with a separate or ClickHouse log database.
type UpstreamRiskRecord struct {
	ID                int64  `gorm:"primaryKey;index:idx_upstream_risk_time,priority:2" json:"id"`
	CreatedAt         int64  `gorm:"index:idx_upstream_risk_time,priority:1;index:idx_upstream_risk_username_time,priority:2;index:idx_upstream_risk_user_time,priority:2;index:idx_upstream_risk_token_name_time,priority:2;index:idx_upstream_risk_token_time,priority:2;index:idx_upstream_risk_channel_time,priority:2;index:idx_upstream_risk_model_time,priority:2;index:idx_upstream_risk_node_time,priority:2;index:idx_upstream_risk_ip_time,priority:2" json:"created_at"`
	RequestID         string `gorm:"size:128;index" json:"request_id"`
	UserID            int    `gorm:"index:idx_upstream_risk_user_time,priority:1" json:"user_id"`
	Username          string `gorm:"size:191;index:idx_upstream_risk_username_time,priority:1" json:"username"`
	TokenID           int    `gorm:"index:idx_upstream_risk_token_time,priority:1" json:"token_id"`
	TokenName         string `gorm:"size:191;index:idx_upstream_risk_token_name_time,priority:1" json:"token_name"`
	ChannelID         int    `gorm:"index:idx_upstream_risk_channel_time,priority:1" json:"channel_id"`
	ChannelName       string `gorm:"size:191" json:"channel_name"`
	ModelName         string `gorm:"size:191;index:idx_upstream_risk_model_time,priority:1" json:"model_name"`
	UpstreamModelName string `gorm:"size:191" json:"upstream_model_name"`
	Group             string `gorm:"column:group_name;size:191;index" json:"group"`
	NodeName          string `gorm:"size:191;index:idx_upstream_risk_node_time,priority:1" json:"node_name"`
	ClientIP          string `gorm:"size:64;index:idx_upstream_risk_ip_time,priority:1" json:"client_ip"`
	Endpoint          string `gorm:"size:255" json:"endpoint"`
	StatusCode        int    `json:"status_code"`
	ErrorCode         string `gorm:"size:64" json:"error_code"`
	ErrorMessage      string `gorm:"type:text" json:"error_message"`
	RequestBytes      int64  `json:"request_bytes"`
	ResponseBytes     int64  `json:"response_bytes"`
	CaptureComplete   bool   `json:"capture_complete"`
}

type UpstreamRiskPayload struct {
	RecordID int64 `gorm:"primaryKey;autoIncrement:false"`
	// Gzip-compressed TXT is stored once, never returned by a list query.
	Data BlobData `gorm:"not null" json:"-"`
}

type UpstreamRiskFilter struct {
	Start, End                                                           int64
	Username, TokenName, ModelName, RequestID, Group, ClientIP, NodeName string
	UserID, TokenID, ChannelID                                           int
	Page, PageSize                                                       int
}

func CreateUpstreamRiskRecord(ctx context.Context, row *UpstreamRiskRecord, compressed []byte) error {
	if row == nil || len(compressed) == 0 {
		return errors.New("empty upstream risk record")
	}
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(row).Error; err != nil {
			return err
		}
		return tx.Create(&UpstreamRiskPayload{RecordID: row.ID, Data: compressed}).Error
	})
}

func upstreamRiskQuery(ctx context.Context, filter UpstreamRiskFilter) *gorm.DB {
	query := DB.WithContext(ctx).Model(&UpstreamRiskRecord{})
	if filter.Start > 0 {
		query = query.Where("created_at >= ?", filter.Start)
	}
	if filter.End > 0 {
		query = query.Where("created_at <= ?", filter.End)
	}
	if filter.Username != "" {
		query = query.Where("username = ?", filter.Username)
	}
	if filter.UserID > 0 {
		query = query.Where("user_id = ?", filter.UserID)
	}
	if filter.TokenName != "" {
		query = query.Where("token_name = ?", filter.TokenName)
	}
	if filter.TokenID > 0 {
		query = query.Where("token_id = ?", filter.TokenID)
	}
	if filter.ModelName != "" {
		query = query.Where("model_name = ?", filter.ModelName)
	}
	if filter.RequestID != "" {
		query = query.Where("request_id = ?", filter.RequestID)
	}
	if filter.ChannelID > 0 {
		query = query.Where("channel_id = ?", filter.ChannelID)
	}
	if filter.Group != "" {
		query = query.Where("group_name = ?", filter.Group)
	}
	if filter.ClientIP != "" {
		query = query.Where("client_ip = ?", filter.ClientIP)
	}
	if filter.NodeName != "" {
		query = query.Where("node_name = ?", filter.NodeName)
	}
	return query
}

func ListUpstreamRiskRecords(ctx context.Context, filter UpstreamRiskFilter) ([]UpstreamRiskRecord, int64, error) {
	rows := []UpstreamRiskRecord{}
	var total int64
	query := upstreamRiskQuery(ctx, filter)
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	err := query.Order("created_at DESC, id DESC").Offset((filter.Page - 1) * filter.PageSize).Limit(filter.PageSize).Find(&rows).Error
	return rows, total, err
}

func GetUpstreamRiskRecord(ctx context.Context, id int64) (UpstreamRiskRecord, []byte, error) {
	var row UpstreamRiskRecord
	if err := DB.WithContext(ctx).First(&row, id).Error; err != nil {
		return row, nil, err
	}
	var payload UpstreamRiskPayload
	err := DB.WithContext(ctx).First(&payload, "record_id = ?", id).Error
	return row, []byte(payload.Data), err
}

// WalkUpstreamRiskRecords freezes the upper ID then keyset-pages metadata. It
// never holds a transaction or all payloads while a client downloads a ZIP.
func WalkUpstreamRiskRecords(ctx context.Context, filter UpstreamRiskFilter, visit func(UpstreamRiskRecord, []byte) error) error {
	var newest UpstreamRiskRecord
	err := upstreamRiskQuery(ctx, filter).Select("id").Order("id DESC").First(&newest).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var after int64
	for {
		var rows []UpstreamRiskRecord
		if err := upstreamRiskQuery(ctx, filter).Where("id > ? AND id <= ?", after, newest.ID).Order("id ASC").Limit(100).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}
		for _, row := range rows {
			if err := ctx.Err(); err != nil {
				return err
			}
			var payload UpstreamRiskPayload
			if err := DB.WithContext(ctx).First(&payload, "record_id = ?", row.ID).Error; err != nil {
				return err
			}
			if err := visit(row, []byte(payload.Data)); err != nil {
				return err
			}
			after = row.ID
		}
	}
}
