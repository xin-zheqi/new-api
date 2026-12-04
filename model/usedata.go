package model

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// QuotaData 柱状图数据
type QuotaData struct {
	Id        int    `json:"id"`
	UserID    int    `json:"user_id" gorm:"index;index:idx_qdt_user_created_at,priority:1"`
	Username  string `json:"username" gorm:"index:idx_qdt_model_user_name,priority:2;size:64;default:''"`
	ModelName string `json:"model_name" gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index:idx_qdt_created_at,priority:2;index:idx_qdt_user_created_at,priority:2"`
	UseGroup  string `json:"use_group" gorm:"index;size:64;default:''"`
	TokenID   int    `json:"token_id" gorm:"index;default:0"`
	ChannelID int    `json:"channel_id" gorm:"index;default:0"`
	NodeName  string `json:"node_name" gorm:"index;size:64;default:''"`
	TokenUsed int    `json:"token_used" gorm:"default:0"`
	Count     int    `json:"count" gorm:"default:0"`
	Quota     int    `json:"quota" gorm:"default:0"`
}

type QuotaDataLogParams struct {
	UserID    int
	Username  string
	ModelName string
	Quota     int
	CreatedAt int64
	TokenUsed int
	UseGroup  string
	TokenID   int
	ChannelID int
	NodeName  string
}

func UpdateQuotaData() {
	for {
		if common.DataExportEnabled {
			common.SysLog("正在更新数据看板数据...")
			SaveQuotaDataCache()
		}
		time.Sleep(time.Duration(common.DataExportInterval) * time.Minute)
	}
}

var CacheQuotaData = make(map[string]*QuotaData)
var CacheQuotaDataLock = sync.Mutex{}
var quotaDataFlushLock sync.Mutex

func logQuotaDataCache(quotaData *QuotaData) {
	key := fmt.Sprintf("%d\x00%s\x00%s\x00%d\x00%s\x00%d\x00%d\x00%s",
		quotaData.UserID,
		quotaData.Username,
		quotaData.ModelName,
		quotaData.CreatedAt,
		quotaData.UseGroup,
		quotaData.TokenID,
		quotaData.ChannelID,
		quotaData.NodeName,
	)
	count := quotaData.Count
	quota := quotaData.Quota
	tokenUsed := quotaData.TokenUsed
	cachedQuotaData, ok := CacheQuotaData[key]
	if ok {
		cachedQuotaData.Count += count
		cachedQuotaData.Quota += quota
		cachedQuotaData.TokenUsed += tokenUsed
		quotaData = cachedQuotaData
	}
	CacheQuotaData[key] = quotaData
}

func LogQuotaData(params QuotaDataLogParams) {
	// 只精确到小时
	createdAt := params.CreatedAt - (params.CreatedAt % 3600)
	quotaData := &QuotaData{
		UserID:    params.UserID,
		Username:  params.Username,
		ModelName: params.ModelName,
		CreatedAt: createdAt,
		UseGroup:  params.UseGroup,
		TokenID:   params.TokenID,
		ChannelID: params.ChannelID,
		NodeName:  params.NodeName,
		Count:     1,
		Quota:     params.Quota,
		TokenUsed: params.TokenUsed,
	}

	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	logQuotaDataCache(quotaData)
}

func SaveQuotaDataCache() {
	// Serialize periodic and shutdown flushes, but never hold the request-side
	// cache lock while waiting for a remote database.
	quotaDataFlushLock.Lock()
	defer quotaDataFlushLock.Unlock()
	CacheQuotaDataLock.Lock()
	pending := CacheQuotaData
	CacheQuotaData = make(map[string]*QuotaData)
	CacheQuotaDataLock.Unlock()
	saved := 0
	for _, quotaData := range pending {
		var existing QuotaData
		err := DB.Table("quota_data").Select("id").
			Where("user_id = ? and username = ? and model_name = ? and created_at = ? and use_group = ? and token_id = ? and channel_id = ? and node_name = ?",
				quotaData.UserID, quotaData.Username, quotaData.ModelName, quotaData.CreatedAt, quotaData.UseGroup, quotaData.TokenID, quotaData.ChannelID, quotaData.NodeName).
			First(&existing).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Create a copy: a failed insert can still assign an ID to its
			// argument, which must not become part of a later retry.
			row := *quotaData
			err = DB.Table("quota_data").Create(&row).Error
		} else if err == nil {
			// Historical/concurrent inserts can share dimensions. Readers sum
			// those rows, so apply this delta once rather than to every match.
			err = DB.Table("quota_data").Where("id = ?", existing.Id).
				Updates(map[string]interface{}{
					"count":      gorm.Expr("count + ?", quotaData.Count),
					"quota":      gorm.Expr("quota + ?", quotaData.Quota),
					"token_used": gorm.Expr("token_used + ?", quotaData.TokenUsed),
				}).Error
		}
		if err != nil {
			common.SysError(fmt.Sprintf("failed to save quota data: %s", err))
			CacheQuotaDataLock.Lock()
			logQuotaDataCache(quotaData)
			CacheQuotaDataLock.Unlock()
			continue
		}
		saved++
	}
	common.SysLog(fmt.Sprintf("保存数据看板数据成功，共保存%d条数据", saved))
}

// The following dashboard queries only display historical usage. Accounting and
// the cache flush above always use DB, including their reads before writes.
func GetQuotaDataByUsername(username string, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	return readFromReplica(DB, func(db *gorm.DB) ([]*QuotaData, error) {
		var quotaDatas []*QuotaData
		err := db.Table("quota_data").
			Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used").
			Where("username = ? and created_at >= ? and created_at <= ?", username, startTime, endTime).
			Group("user_id, username, model_name, created_at").
			Find(&quotaDatas).Error
		return quotaDatas, err
	})
}

func GetQuotaDataByUserId(userId int, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	return readFromReplica(DB, func(db *gorm.DB) ([]*QuotaData, error) {
		var quotaDatas []*QuotaData
		err := db.Table("quota_data").
			Select("user_id, username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used").
			Where("user_id = ? and created_at >= ? and created_at <= ?", userId, startTime, endTime).
			Group("user_id, username, model_name, created_at").
			Find(&quotaDatas).Error
		return quotaDatas, err
	})
}

func GetQuotaDataGroupByUser(startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	return readFromReplica(DB, func(db *gorm.DB) ([]*QuotaData, error) {
		var quotaDatas []*QuotaData
		err := db.Table("quota_data").
			Select("username, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used").
			Where("created_at >= ? and created_at <= ?", startTime, endTime).
			Group("username, created_at").
			Find(&quotaDatas).Error
		return quotaDatas, err
	})
}

func GetAllQuotaDates(startTime int64, endTime int64, username string) (quotaData []*QuotaData, err error) {
	if username != "" {
		return GetQuotaDataByUsername(username, startTime, endTime)
	}
	return readFromReplica(DB, func(db *gorm.DB) ([]*QuotaData, error) {
		var quotaDatas []*QuotaData
		err := db.Table("quota_data").
			Select("model_name, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, created_at").
			Where("created_at >= ? and created_at <= ?", startTime, endTime).
			Group("model_name, created_at").Find(&quotaDatas).Error
		return quotaDatas, err
	})
}
