package model

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/cachex"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/samber/hot"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Subscription duration units
const (
	SubscriptionDurationYear   = "year"
	SubscriptionDurationMonth  = "month"
	SubscriptionDurationDay    = "day"
	SubscriptionDurationHour   = "hour"
	SubscriptionDurationCustom = "custom"
)

// Subscription quota reset period
const (
	SubscriptionResetNever   = "never"
	SubscriptionResetDaily   = "daily"
	SubscriptionResetWeekly  = "weekly"
	SubscriptionResetMonthly = "monthly"
	SubscriptionResetCustom  = "custom"
)

var (
	ErrSubscriptionOrderNotFound          = errors.New("subscription order not found")
	ErrSubscriptionOrderStatusInvalid     = errors.New("subscription order status invalid")
	ErrSubscriptionPaymentMismatch        = errors.New("subscription payment details do not match the order")
	ErrSubscriptionPurchaseLimit          = errors.New("subscription purchase limit reached")
	ErrSubscriptionPlanSnapshotInvalid    = errors.New("subscription plan snapshot is invalid")
	ErrSubscriptionBalancePaymentDisabled = errors.New("subscription balance payment is disabled")
	ErrSubscriptionInsufficientBalance    = errors.New("insufficient balance")
)

const (
	subscriptionPlanCacheNamespace     = "new-api:subscription_plan:v1"
	subscriptionPlanInfoCacheNamespace = "new-api:subscription_plan_info:v1"
)

var (
	subscriptionPlanCacheOnce     sync.Once
	subscriptionPlanInfoCacheOnce sync.Once

	subscriptionPlanCache     *cachex.HybridCache[SubscriptionPlan]
	subscriptionPlanInfoCache *cachex.HybridCache[SubscriptionPlanInfo]
)

func subscriptionPlanCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_TTL", 300)
	if ttlSeconds <= 0 {
		ttlSeconds = 300
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanInfoCacheTTL() time.Duration {
	ttlSeconds := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_TTL", 120)
	if ttlSeconds <= 0 {
		ttlSeconds = 120
	}
	return time.Duration(ttlSeconds) * time.Second
}

func subscriptionPlanCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_CACHE_CAP", 5000)
	if capacity <= 0 {
		capacity = 5000
	}
	return capacity
}

func subscriptionPlanInfoCacheCapacity() int {
	capacity := common.GetEnvOrDefault("SUBSCRIPTION_PLAN_INFO_CACHE_CAP", 10000)
	if capacity <= 0 {
		capacity = 10000
	}
	return capacity
}

func getSubscriptionPlanCache() *cachex.HybridCache[SubscriptionPlan] {
	subscriptionPlanCacheOnce.Do(func() {
		ttl := subscriptionPlanCacheTTL()
		subscriptionPlanCache = cachex.NewHybridCache[SubscriptionPlan](cachex.HybridCacheConfig[SubscriptionPlan]{
			Namespace: cachex.Namespace(subscriptionPlanCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlan]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlan] {
				return hot.NewHotCache[string, SubscriptionPlan](hot.LRU, subscriptionPlanCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanCache
}

func getSubscriptionPlanInfoCache() *cachex.HybridCache[SubscriptionPlanInfo] {
	subscriptionPlanInfoCacheOnce.Do(func() {
		ttl := subscriptionPlanInfoCacheTTL()
		subscriptionPlanInfoCache = cachex.NewHybridCache[SubscriptionPlanInfo](cachex.HybridCacheConfig[SubscriptionPlanInfo]{
			Namespace: cachex.Namespace(subscriptionPlanInfoCacheNamespace),
			Redis:     common.RDB,
			RedisEnabled: func() bool {
				return common.RedisEnabled && common.RDB != nil
			},
			RedisCodec: cachex.JSONCodec[SubscriptionPlanInfo]{},
			Memory: func() *hot.HotCache[string, SubscriptionPlanInfo] {
				return hot.NewHotCache[string, SubscriptionPlanInfo](hot.LRU, subscriptionPlanInfoCacheCapacity()).
					WithTTL(ttl).
					WithJanitor().
					Build()
			},
		})
	})
	return subscriptionPlanInfoCache
}

func subscriptionPlanCacheKey(id int) string {
	if id <= 0 {
		return ""
	}
	return strconv.Itoa(id)
}

func InvalidateSubscriptionPlanCache(planId int) {
	if planId <= 0 {
		return
	}
	cache := getSubscriptionPlanCache()
	_, _ = cache.DeleteMany([]string{subscriptionPlanCacheKey(planId)})
	infoCache := getSubscriptionPlanInfoCache()
	_ = infoCache.Purge()
}

// Subscription plan
type SubscriptionPlan struct {
	Id int `json:"id"`

	Title    string `json:"title" gorm:"type:varchar(128);not null"`
	Subtitle string `json:"subtitle" gorm:"type:varchar(255);default:''"`

	// Display money amount (follow existing code style: float64 for money)
	PriceAmount float64 `json:"price_amount" gorm:"type:decimal(10,6);not null;default:0"`
	Currency    string  `json:"currency" gorm:"type:varchar(8);not null;default:'USD'"`

	DurationUnit  string `json:"duration_unit" gorm:"type:varchar(16);not null;default:'month'"`
	DurationValue int    `json:"duration_value" gorm:"type:int;not null;default:1"`
	CustomSeconds int64  `json:"custom_seconds" gorm:"type:bigint;not null;default:0"`

	Enabled   bool `json:"enabled" gorm:"default:true"`
	SortOrder int  `json:"sort_order" gorm:"type:int;default:0"`

	// Allow falling back to wallet balance after subscription quota is exhausted (empty = true)
	AllowWalletOverflow *bool `json:"allow_wallet_overflow"`
	// Deprecated compatibility field. New invoice eligibility is determined by
	// the verified payment snapshot on UserSubscription.
	InvoiceEligible bool `json:"invoice_eligible" gorm:"index"`

	StripePriceId         string `json:"stripe_price_id" gorm:"type:varchar(128);default:''"`
	CreemProductId        string `json:"creem_product_id" gorm:"type:varchar(128);default:''"`
	WaffoPancakeProductId string `json:"waffo_pancake_product_id" gorm:"type:varchar(128);default:''"`

	// Max purchases per user (0 = unlimited)
	MaxPurchasePerUser int `json:"max_purchase_per_user" gorm:"type:int;default:0"`

	// Upgrade user group after purchase (empty = no change)
	UpgradeGroup string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`

	// Downgrade user group on expiry (empty = revert to the group held before purchase)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Total quota (amount in quota units, 0 = unlimited)
	TotalAmount int64 `json:"total_amount" gorm:"type:bigint;not null;default:0"`

	// Quota reset period for plan
	QuotaResetPeriod        string `json:"quota_reset_period" gorm:"type:varchar(16);default:'never'"`
	QuotaResetCustomSeconds int64  `json:"quota_reset_custom_seconds" gorm:"type:bigint;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (p *SubscriptionPlan) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	p.CreatedAt = now
	p.UpdatedAt = now
	return nil
}

func (p *SubscriptionPlan) BeforeUpdate(tx *gorm.DB) error {
	p.UpdatedAt = common.GetTimestamp()
	return nil
}

func (p *SubscriptionPlan) NormalizeDefaults() {
	if p.AllowWalletOverflow == nil {
		p.AllowWalletOverflow = common.GetPointer(true)
	}
}

const subscriptionPlanSnapshotVersion = 1

const (
	maxSubscriptionDurationYears   = 100
	maxSubscriptionDurationMonths  = maxSubscriptionDurationYears * 12
	maxSubscriptionDurationDays    = 36525
	maxSubscriptionDurationHours   = maxSubscriptionDurationDays * 24
	maxSubscriptionDurationSeconds = int64(maxSubscriptionDurationHours) * 60 * 60
)

// subscriptionPlanSnapshot freezes every plan field used to fulfill an
// external payment. Product identifiers are included so callbacks can be
// checked against the product that was selected when checkout started.
type subscriptionPlanSnapshot struct {
	Version                 int     `json:"version"`
	Title                   string  `json:"title"`
	PriceAmount             float64 `json:"price_amount"`
	Currency                string  `json:"currency"`
	DurationUnit            string  `json:"duration_unit"`
	DurationValue           int     `json:"duration_value"`
	CustomSeconds           int64   `json:"custom_seconds"`
	TotalAmount             int64   `json:"total_amount"`
	QuotaResetPeriod        string  `json:"quota_reset_period"`
	QuotaResetCustomSeconds int64   `json:"quota_reset_custom_seconds"`
	UpgradeGroup            string  `json:"upgrade_group"`
	DowngradeGroup          string  `json:"downgrade_group"`
	AllowWalletOverflow     *bool   `json:"allow_wallet_overflow"`
	// Deprecated snapshot field retained so historical orders remain readable.
	InvoiceEligible       bool   `json:"invoice_eligible"`
	MaxPurchasePerUser    int    `json:"max_purchase_per_user"`
	StripePriceId         string `json:"stripe_price_id"`
	CreemProductId        string `json:"creem_product_id"`
	WaffoPancakeProductId string `json:"waffo_pancake_product_id"`
}

func validateSubscriptionPlanEntitlements(plan *SubscriptionPlan) error {
	if plan == nil || plan.Id <= 0 {
		return errors.New("invalid subscription plan")
	}
	if strings.TrimSpace(plan.Title) == "" {
		return errors.New("subscription plan title is empty")
	}
	if math.IsNaN(plan.PriceAmount) || math.IsInf(plan.PriceAmount, 0) || plan.PriceAmount < 0 || plan.PriceAmount > 9999 {
		return errors.New("invalid subscription plan price")
	}
	if plan.Currency == "" {
		return errors.New("subscription plan currency is empty")
	}
	if currency, err := NormalizePaymentCurrency(plan.Currency); err != nil || currency != plan.Currency {
		return errors.New("invalid subscription plan currency")
	}
	if plan.TotalAmount < 0 || plan.MaxPurchasePerUser < 0 {
		return errors.New("invalid subscription plan quota or purchase limit")
	}
	switch plan.DurationUnit {
	case SubscriptionDurationYear:
		if plan.DurationValue <= 0 || plan.DurationValue > maxSubscriptionDurationYears {
			return errors.New("invalid subscription plan duration")
		}
	case SubscriptionDurationMonth:
		if plan.DurationValue <= 0 || plan.DurationValue > maxSubscriptionDurationMonths {
			return errors.New("invalid subscription plan duration")
		}
	case SubscriptionDurationDay:
		if plan.DurationValue <= 0 || plan.DurationValue > maxSubscriptionDurationDays {
			return errors.New("invalid subscription plan duration")
		}
	case SubscriptionDurationHour:
		if plan.DurationValue <= 0 || plan.DurationValue > maxSubscriptionDurationHours {
			return errors.New("invalid subscription plan duration")
		}
	case SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 || plan.CustomSeconds > maxSubscriptionDurationSeconds {
			return errors.New("invalid subscription plan custom duration")
		}
	default:
		return errors.New("invalid subscription plan duration unit")
	}
	resetPeriod := strings.TrimSpace(plan.QuotaResetPeriod)
	if resetPeriod == "" {
		resetPeriod = SubscriptionResetNever
	}
	switch resetPeriod {
	case SubscriptionResetNever, SubscriptionResetDaily, SubscriptionResetWeekly, SubscriptionResetMonthly:
		if plan.QuotaResetCustomSeconds < 0 {
			return errors.New("invalid subscription plan reset interval")
		}
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 || plan.QuotaResetCustomSeconds > maxSubscriptionDurationSeconds {
			return errors.New("invalid subscription plan reset interval")
		}
	default:
		return errors.New("invalid subscription plan reset period")
	}
	return nil
}

func newSubscriptionPlanSnapshot(plan *SubscriptionPlan) (*subscriptionPlanSnapshot, error) {
	if err := validateSubscriptionPlanEntitlements(plan); err != nil {
		return nil, err
	}
	allowWalletOverflow := true
	if plan.AllowWalletOverflow != nil {
		allowWalletOverflow = *plan.AllowWalletOverflow
	}
	return &subscriptionPlanSnapshot{
		Version:                 subscriptionPlanSnapshotVersion,
		Title:                   plan.Title,
		PriceAmount:             plan.PriceAmount,
		Currency:                plan.Currency,
		DurationUnit:            plan.DurationUnit,
		DurationValue:           plan.DurationValue,
		CustomSeconds:           plan.CustomSeconds,
		TotalAmount:             plan.TotalAmount,
		QuotaResetPeriod:        NormalizeResetPeriod(plan.QuotaResetPeriod),
		QuotaResetCustomSeconds: plan.QuotaResetCustomSeconds,
		UpgradeGroup:            plan.UpgradeGroup,
		DowngradeGroup:          plan.DowngradeGroup,
		AllowWalletOverflow:     &allowWalletOverflow,
		InvoiceEligible:         plan.InvoiceEligible,
		MaxPurchasePerUser:      plan.MaxPurchasePerUser,
		StripePriceId:           strings.TrimSpace(plan.StripePriceId),
		CreemProductId:          strings.TrimSpace(plan.CreemProductId),
		WaffoPancakeProductId:   strings.TrimSpace(plan.WaffoPancakeProductId),
	}, nil
}

func subscriptionPlanForOrderTx(tx *gorm.DB, order *SubscriptionOrder) (*SubscriptionPlan, error) {
	if tx == nil || order == nil || order.PlanId <= 0 {
		return nil, ErrSubscriptionPlanSnapshotInvalid
	}
	if strings.TrimSpace(order.PlanSnapshot) == "" {
		// Orders created before plan snapshots were introduced retain the old
		// behavior. A non-empty but invalid snapshot never falls back, because
		// doing so would silently deliver different entitlements.
		return getSubscriptionPlanByIdTx(tx, order.PlanId)
	}
	var snapshot subscriptionPlanSnapshot
	if err := common.UnmarshalJsonStr(order.PlanSnapshot, &snapshot); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrSubscriptionPlanSnapshotInvalid, err)
	}
	if snapshot.Version != subscriptionPlanSnapshotVersion {
		return nil, fmt.Errorf("%w: unsupported version %d", ErrSubscriptionPlanSnapshotInvalid, snapshot.Version)
	}
	if snapshot.AllowWalletOverflow == nil {
		return nil, fmt.Errorf("%w: missing allow_wallet_overflow", ErrSubscriptionPlanSnapshotInvalid)
	}
	plan := &SubscriptionPlan{
		Id:                      order.PlanId,
		Title:                   snapshot.Title,
		PriceAmount:             snapshot.PriceAmount,
		Currency:                snapshot.Currency,
		DurationUnit:            snapshot.DurationUnit,
		DurationValue:           snapshot.DurationValue,
		CustomSeconds:           snapshot.CustomSeconds,
		Enabled:                 true,
		AllowWalletOverflow:     snapshot.AllowWalletOverflow,
		InvoiceEligible:         snapshot.InvoiceEligible,
		StripePriceId:           snapshot.StripePriceId,
		CreemProductId:          snapshot.CreemProductId,
		WaffoPancakeProductId:   snapshot.WaffoPancakeProductId,
		MaxPurchasePerUser:      snapshot.MaxPurchasePerUser,
		UpgradeGroup:            snapshot.UpgradeGroup,
		DowngradeGroup:          snapshot.DowngradeGroup,
		TotalAmount:             snapshot.TotalAmount,
		QuotaResetPeriod:        snapshot.QuotaResetPeriod,
		QuotaResetCustomSeconds: snapshot.QuotaResetCustomSeconds,
	}
	if err := validateSubscriptionPlanEntitlements(plan); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrSubscriptionPlanSnapshotInvalid, err)
	}
	return plan, nil
}

// Subscription order (payment -> webhook -> create UserSubscription)
type SubscriptionOrder struct {
	Id     int     `json:"id"`
	UserId int     `json:"user_id" gorm:"index"`
	PlanId int     `json:"plan_id" gorm:"index"`
	Money  float64 `json:"money"`

	// Exact monetary snapshots use millionths of the major currency unit. Money
	// remains for compatibility with existing order and top-up views.
	ExpectedAmountMicros int64  `json:"expected_amount_micros" gorm:"type:bigint;not null;default:0"`
	ExpectedCurrency     string `json:"expected_currency" gorm:"type:varchar(8);not null;default:''"`
	PaidAmountMicros     int64  `json:"paid_amount_micros" gorm:"type:bigint;not null;default:0"`
	PaidCurrency         string `json:"paid_currency" gorm:"type:varchar(8);not null;default:''"`
	PlanSnapshot         string `json:"-" gorm:"type:text"`

	TradeNo           string `json:"trade_no" gorm:"unique;type:varchar(255)"`
	PaymentMethod     string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider   string `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	Status            string `json:"status"`
	CreateTime        int64  `json:"create_time"`
	PaymentExpireTime int64  `json:"payment_expire_time" gorm:"type:bigint;not null;default:0;index"`
	CompleteTime      int64  `json:"complete_time"`

	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
}

func (o *SubscriptionOrder) Insert() error {
	if o.CreateTime == 0 {
		o.CreateTime = common.GetTimestamp()
	}
	return DB.Create(o).Error
}

func (o *SubscriptionOrder) Update() error {
	return DB.Save(o).Error
}

const subscriptionSQLiteTransactionAttempts = 4

// isSubscriptionSQLiteLockError identifies the transient errors returned when
// two SQLite writers contend for the database. SQLite does not support
// SELECT ... FOR UPDATE, so callers acquire a write reservation first and
// retry the whole transaction when the driver still reports a busy snapshot.
func isSubscriptionSQLiteLockError(err error) bool {
	if err == nil || !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "sqlite_busy") ||
		strings.Contains(message, "sqlite_locked") ||
		strings.Contains(message, "database is locked") ||
		strings.Contains(message, "database table is locked")
}

func runSubscriptionTransaction(operation func(*gorm.DB) error) error {
	var err error
	for attempt := 0; attempt < subscriptionSQLiteTransactionAttempts; attempt++ {
		err = DB.Transaction(operation)
		if !isSubscriptionSQLiteLockError(err) {
			return err
		}
		if attempt+1 < subscriptionSQLiteTransactionAttempts {
			time.Sleep(time.Duration(attempt+1) * 5 * time.Millisecond)
		}
	}
	return err
}

// lockSubscriptionUserTx serializes all subscription reservations and grants
// for one user. On MySQL/PostgreSQL this is a row lock. SQLite has no row-lock
// syntax; a no-op UPDATE upgrades the transaction to a writer before any
// entitlement counts are read, which prevents the deferred-transaction race
// where two callbacks both observe the same count.
func lockSubscriptionUserTx(tx *gorm.DB, userId int) error {
	if tx == nil || userId <= 0 {
		return errors.New("invalid subscription user lock")
	}
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		result := tx.Model(&User{}).
			Where("id = ?", userId).
			UpdateColumn("quota", gorm.Expr("quota"))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	}
	var user User
	return lockForUpdate(tx).Select("id").Where("id = ?", userId).First(&user).Error
}

// pendingSubscriptionOrdersTx returns every still-payable order. Do not add a
// time cutoff here: an external gateway may confirm a checkout long after it
// was created, and releasing that reservation would make a later payment
// exceed the purchase limit.
func pendingSubscriptionOrdersTx(tx *gorm.DB, userId int, planId int) ([]SubscriptionOrder, error) {
	var orders []SubscriptionOrder
	err := tx.Where("user_id = ? AND plan_id = ? AND status = ?", userId, planId, common.TopUpStatusPending).
		Order("create_time asc, id asc").Find(&orders).Error
	return orders, err
}

// effectivePendingSubscriptionLimitTx computes the strictest purchase limit
// among the current plan and all existing pending order snapshots. This keeps
// older checkouts' reservations valid even if an administrator changes the
// plan limit while a payment is in flight.
func effectivePendingSubscriptionLimitTx(tx *gorm.DB, plan *SubscriptionPlan, pending []SubscriptionOrder) (int64, error) {
	if plan == nil {
		return 0, errors.New("invalid subscription plan")
	}
	limit := int64(plan.MaxPurchasePerUser)
	for i := range pending {
		pendingPlan, err := subscriptionPlanForOrderTx(tx, &pending[i])
		if err != nil {
			return 0, err
		}
		pendingLimit := int64(pendingPlan.MaxPurchasePerUser)
		if pendingLimit > 0 && (limit == 0 || pendingLimit < limit) {
			limit = pendingLimit
		}
	}
	return limit, nil
}

// ensureSubscriptionReservationTx checks the number of already fulfilled and
// pending purchases before inserting another reservation or non-payment
// grant. The pending rows are included because they represent external
// payments that can still settle.
func ensureSubscriptionReservationTx(tx *gorm.DB, userId int, plan *SubscriptionPlan) error {
	if tx == nil || plan == nil {
		return errors.New("invalid subscription reservation")
	}
	pending, err := pendingSubscriptionOrdersTx(tx, userId, plan.Id)
	if err != nil {
		return err
	}
	limit, err := effectivePendingSubscriptionLimitTx(tx, plan, pending)
	if err != nil {
		return err
	}
	if limit == 0 {
		return nil
	}
	var subscriptionCount int64
	if err := tx.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, plan.Id).
		Count(&subscriptionCount).Error; err != nil {
		return err
	}
	if subscriptionCount+int64(len(pending))+1 > limit {
		return ErrSubscriptionPurchaseLimit
	}
	return nil
}

// CreatePendingSubscriptionOrder reserves a purchase slot atomically. Recent
// pending checkouts count toward the plan limit so parallel requests cannot
// create multiple payable orders for the same remaining slot.
func CreatePendingSubscriptionOrder(order *SubscriptionOrder, plan *SubscriptionPlan) error {
	if order == nil || order.UserId <= 0 || order.PlanId <= 0 || order.TradeNo == "" || order.Status != common.TopUpStatusPending {
		return errors.New("invalid pending subscription order")
	}
	if plan == nil || plan.Id != order.PlanId {
		return errors.New("pending subscription order plan mismatch")
	}
	if order.ExpectedAmountMicros <= 0 {
		return errors.New("invalid pending subscription payment amount")
	}
	currency, err := normalizeSubscriptionPaymentCurrency(order.ExpectedCurrency)
	if err != nil || currency != order.ExpectedCurrency {
		return errors.New("invalid pending subscription payment currency")
	}
	snapshot, err := newSubscriptionPlanSnapshot(plan)
	if err != nil {
		return err
	}
	switch order.PaymentProvider {
	case PaymentProviderEpay:
	case PaymentProviderWechat:
	case PaymentProviderStripe:
		if snapshot.StripePriceId == "" {
			return errors.New("subscription plan has no Stripe price ID")
		}
	case PaymentProviderCreem:
		if snapshot.CreemProductId == "" {
			return errors.New("subscription plan has no Creem product ID")
		}
	case PaymentProviderWaffoPancake:
		if snapshot.WaffoPancakeProductId == "" {
			return errors.New("subscription plan has no Waffo Pancake product ID")
		}
	default:
		return errors.New("invalid pending subscription payment provider")
	}
	snapshotJSON, err := common.Marshal(snapshot)
	if err != nil {
		return fmt.Errorf("serialize subscription plan snapshot: %w", err)
	}
	order.PlanSnapshot = string(snapshotJSON)
	if order.CreateTime == 0 {
		order.CreateTime = common.GetTimestamp()
	}
	return runSubscriptionTransaction(func(tx *gorm.DB) error {
		if err := lockSubscriptionUserTx(tx, order.UserId); err != nil {
			return err
		}
		if err := ensureSubscriptionReservationTx(tx, order.UserId, &SubscriptionPlan{
			Id:                 plan.Id,
			MaxPurchasePerUser: snapshot.MaxPurchasePerUser,
		}); err != nil {
			return err
		}
		return tx.Create(order).Error
	})
}

func FindSubscriptionOrderByTradeNo(tradeNo string) (*SubscriptionOrder, error) {
	if tradeNo == "" {
		return nil, ErrSubscriptionOrderNotFound
	}
	var order SubscriptionOrder
	if err := DB.Where("trade_no = ?", tradeNo).First(&order).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrSubscriptionOrderNotFound
		}
		return nil, err
	}
	return &order, nil
}

func GetSubscriptionOrderByTradeNo(tradeNo string) *SubscriptionOrder {
	order, err := FindSubscriptionOrderByTradeNo(tradeNo)
	if err != nil {
		return nil
	}
	return order
}

// User subscription instance
type UserSubscription struct {
	Id     int `json:"id"`
	UserId int `json:"user_id" gorm:"index;index:idx_user_sub_active,priority:1;index:idx_user_invoice_eligible_created,priority:1"`
	PlanId int `json:"plan_id" gorm:"index"`

	AmountTotal int64 `json:"amount_total" gorm:"type:bigint;not null;default:0"`
	AmountUsed  int64 `json:"amount_used" gorm:"type:bigint;not null;default:0"`

	StartTime int64  `json:"start_time" gorm:"bigint"`
	EndTime   int64  `json:"end_time" gorm:"bigint;index;index:idx_user_sub_active,priority:3"`
	Status    string `json:"status" gorm:"type:varchar(32);index;index:idx_user_sub_active,priority:2"` // active/expired/cancelled

	Source            string `json:"source" gorm:"type:varchar(32);default:'order'"` // order/admin
	InvoiceEligible   bool   `json:"invoice_eligible" gorm:"index;index:idx_user_invoice_eligible_created,priority:2"`
	PaidAmountMicros  int64  `json:"paid_amount_micros" gorm:"type:bigint;not null;default:0"`
	PaidCurrency      string `json:"paid_currency" gorm:"type:varchar(8);not null;default:''"`
	PlanTitleSnapshot string `json:"-" gorm:"type:varchar(128)"`

	LastResetTime int64 `json:"last_reset_time" gorm:"type:bigint;default:0"`
	NextResetTime int64 `json:"next_reset_time" gorm:"type:bigint;default:0;index"`

	UpgradeGroup  string `json:"upgrade_group" gorm:"type:varchar(64);default:''"`
	PrevUserGroup string `json:"prev_user_group" gorm:"type:varchar(64);default:''"`

	// Downgrade target group on expiry (snapshot from plan; empty = revert to PrevUserGroup)
	DowngradeGroup string `json:"downgrade_group" gorm:"type:varchar(64);default:''"`

	// Whether wallet fallback is allowed after this subscription's quota is exhausted (snapshot from plan)
	AllowWalletOverflow bool `json:"allow_wallet_overflow"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;index:idx_user_invoice_eligible_created,priority:3"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint"`
}

func (s *UserSubscription) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	s.CreatedAt = now
	s.UpdatedAt = now
	return nil
}

func (s *UserSubscription) BeforeUpdate(tx *gorm.DB) error {
	s.UpdatedAt = common.GetTimestamp()
	return nil
}

type SubscriptionSummary struct {
	Subscription *UserSubscription `json:"subscription"`
}

const (
	UserSubscriptionEffectiveStatusActive    = "active"
	UserSubscriptionEffectiveStatusExhausted = "exhausted"
	UserSubscriptionEffectiveStatusExpired   = "expired"
	UserSubscriptionEffectiveStatusCancelled = "cancelled"
)

type AdminUserSubscriptionQuery struct {
	Keyword string
	Status  string
	PlanId  int
	UserId  int
	Source  string
}

type AdminUserSubscriptionRecord struct {
	Id     int `json:"id" gorm:"column:id"`
	UserId int `json:"user_id" gorm:"column:user_id"`
	PlanId int `json:"plan_id" gorm:"column:plan_id"`

	Username    string `json:"username" gorm:"column:username"`
	DisplayName string `json:"display_name" gorm:"column:display_name"`
	Email       string `json:"email" gorm:"column:email"`
	PlanTitle   string `json:"plan_title" gorm:"column:plan_title"`

	AmountTotal     int64   `json:"amount_total" gorm:"column:amount_total"`
	AmountUsed      int64   `json:"amount_used" gorm:"column:amount_used"`
	AmountRemaining int64   `json:"amount_remaining" gorm:"-"`
	UsagePercent    float64 `json:"usage_percent" gorm:"-"`

	StartTime int64  `json:"start_time" gorm:"column:start_time"`
	EndTime   int64  `json:"end_time" gorm:"column:end_time"`
	Status    string `json:"status" gorm:"column:status"`
	Source    string `json:"source" gorm:"column:source"`

	LastResetTime int64 `json:"last_reset_time" gorm:"column:last_reset_time"`
	NextResetTime int64 `json:"next_reset_time" gorm:"column:next_reset_time"`

	UpgradeGroup  string `json:"upgrade_group" gorm:"column:upgrade_group"`
	PrevUserGroup string `json:"prev_user_group" gorm:"column:prev_user_group"`

	CreatedAt       int64  `json:"created_at" gorm:"column:created_at"`
	UpdatedAt       int64  `json:"updated_at" gorm:"column:updated_at"`
	EffectiveStatus string `json:"effective_status" gorm:"-"`
}

func GetUserSubscriptionEffectiveStatus(sub *UserSubscription, now int64) string {
	if sub == nil {
		return UserSubscriptionEffectiveStatusExpired
	}
	status := strings.TrimSpace(sub.Status)
	if status == UserSubscriptionEffectiveStatusCancelled {
		return UserSubscriptionEffectiveStatusCancelled
	}
	if status == UserSubscriptionEffectiveStatusExpired || (status == "active" && sub.EndTime > 0 && sub.EndTime <= now) {
		return UserSubscriptionEffectiveStatusExpired
	}
	if status == "active" && (sub.EndTime == 0 || sub.EndTime > now) && sub.AmountTotal > 0 && sub.AmountUsed >= sub.AmountTotal {
		return UserSubscriptionEffectiveStatusExhausted
	}
	if status == "active" && (sub.EndTime == 0 || sub.EndTime > now) {
		return UserSubscriptionEffectiveStatusActive
	}
	return status
}

func fillAdminUserSubscriptionComputedFields(records []AdminUserSubscriptionRecord) {
	now := GetDBTimestamp()
	for i := range records {
		if records[i].AmountTotal > 0 {
			remaining := records[i].AmountTotal - records[i].AmountUsed
			if remaining < 0 {
				remaining = 0
			}
			records[i].AmountRemaining = remaining
			percent := float64(records[i].AmountUsed) / float64(records[i].AmountTotal) * 100
			if percent < 0 {
				percent = 0
			}
			if percent > 100 {
				percent = 100
			}
			records[i].UsagePercent = percent
		}
		sub := &UserSubscription{
			AmountTotal: records[i].AmountTotal,
			AmountUsed:  records[i].AmountUsed,
			EndTime:     records[i].EndTime,
			Status:      records[i].Status,
		}
		records[i].EffectiveStatus = GetUserSubscriptionEffectiveStatus(sub, now)
	}
}

func applyAdminUserSubscriptionFilters(query *gorm.DB, params AdminUserSubscriptionQuery) *gorm.DB {
	now := GetDBTimestamp()
	switch strings.ToLower(strings.TrimSpace(params.Status)) {
	case UserSubscriptionEffectiveStatusActive:
		query = query.Where("us.status = ? AND (us.end_time = 0 OR us.end_time > ?) AND (us.amount_total = 0 OR us.amount_used < us.amount_total)", "active", now)
	case UserSubscriptionEffectiveStatusExhausted:
		query = query.Where("us.status = ? AND (us.end_time = 0 OR us.end_time > ?) AND us.amount_total > 0 AND us.amount_used >= us.amount_total", "active", now)
	case UserSubscriptionEffectiveStatusExpired:
		query = query.Where("(us.status = ? OR (us.status = ? AND us.end_time > 0 AND us.end_time <= ?))", UserSubscriptionEffectiveStatusExpired, "active", now)
	case UserSubscriptionEffectiveStatusCancelled, "invalidated":
		query = query.Where("us.status = ?", UserSubscriptionEffectiveStatusCancelled)
	}
	if params.PlanId > 0 {
		query = query.Where("us.plan_id = ?", params.PlanId)
	}
	if params.UserId > 0 {
		query = query.Where("us.user_id = ?", params.UserId)
	}
	if source := strings.TrimSpace(params.Source); source != "" {
		query = query.Where("us.source = ?", source)
	}
	if keyword := strings.TrimSpace(params.Keyword); keyword != "" {
		like := "%" + strings.ToLower(keyword) + "%"
		conditions := []string{
			"LOWER(u.username) LIKE ?",
			"LOWER(u.display_name) LIKE ?",
			"LOWER(u.email) LIKE ?",
			"LOWER(COALESCE(NULLIF(us.plan_title_snapshot, ''), sp.title, '')) LIKE ?",
		}
		args := []interface{}{like, like, like, like}
		if id, err := strconv.Atoi(keyword); err == nil && id > 0 {
			conditions = append(conditions, "us.id = ?", "us.user_id = ?", "us.plan_id = ?")
			args = append(args, id, id, id)
		}
		query = query.Where("("+strings.Join(conditions, " OR ")+")", args...)
	}
	return query
}

func ListAdminUserSubscriptions(params AdminUserSubscriptionQuery, offset int, limit int) ([]AdminUserSubscriptionRecord, int64, error) {
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 {
		limit = common.ItemsPerPage
	}
	buildQuery := func() *gorm.DB {
		query := DB.Table("user_subscriptions AS us").
			Joins("LEFT JOIN users AS u ON u.id = us.user_id").
			Joins("LEFT JOIN subscription_plans AS sp ON sp.id = us.plan_id")
		return applyAdminUserSubscriptionFilters(query, params)
	}

	var total int64
	if err := buildQuery().Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var records []AdminUserSubscriptionRecord
	selectColumns := strings.Join([]string{
		"us.id",
		"us.user_id",
		"us.plan_id",
		"COALESCE(u.username, '') AS username",
		"COALESCE(u.display_name, '') AS display_name",
		"COALESCE(u.email, '') AS email",
		"COALESCE(NULLIF(us.plan_title_snapshot, ''), sp.title, '') AS plan_title",
		"us.amount_total",
		"us.amount_used",
		"us.start_time",
		"us.end_time",
		"us.status",
		"us.source",
		"us.last_reset_time",
		"us.next_reset_time",
		"us.upgrade_group",
		"us.prev_user_group",
		"us.created_at",
		"us.updated_at",
	}, ", ")
	if err := buildQuery().
		Select(selectColumns).
		Order("us.end_time desc, us.id desc").
		Offset(offset).
		Limit(limit).
		Find(&records).Error; err != nil {
		return nil, 0, err
	}
	fillAdminUserSubscriptionComputedFields(records)
	return records, total, nil
}

type SubscriptionResetResult struct {
	PlanId           int    `json:"plan_id"`
	MatchedCount     int    `json:"matched_count"`
	ResetCount       int    `json:"reset_count"`
	UserCount        int    `json:"user_count"`
	AdvanceResetTime bool   `json:"advance_reset_time"`
	PlanTitle        string `json:"-"`
	AffectedUserIds  []int  `json:"-"`
}

func calcPlanEndTime(start time.Time, plan *SubscriptionPlan) (int64, error) {
	if plan == nil {
		return 0, errors.New("plan is nil")
	}
	if plan.DurationValue <= 0 && plan.DurationUnit != SubscriptionDurationCustom {
		return 0, errors.New("duration_value must be > 0")
	}
	switch plan.DurationUnit {
	case SubscriptionDurationYear:
		return start.AddDate(plan.DurationValue, 0, 0).Unix(), nil
	case SubscriptionDurationMonth:
		return start.AddDate(0, plan.DurationValue, 0).Unix(), nil
	case SubscriptionDurationDay:
		return start.Add(time.Duration(plan.DurationValue) * 24 * time.Hour).Unix(), nil
	case SubscriptionDurationHour:
		return start.Add(time.Duration(plan.DurationValue) * time.Hour).Unix(), nil
	case SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 {
			return 0, errors.New("custom_seconds must be > 0")
		}
		return start.Add(time.Duration(plan.CustomSeconds) * time.Second).Unix(), nil
	default:
		return 0, fmt.Errorf("invalid duration_unit: %s", plan.DurationUnit)
	}
}

func NormalizeResetPeriod(period string) string {
	switch strings.TrimSpace(period) {
	case SubscriptionResetDaily, SubscriptionResetWeekly, SubscriptionResetMonthly, SubscriptionResetCustom:
		return strings.TrimSpace(period)
	default:
		return SubscriptionResetNever
	}
}

func calcNextResetTime(base time.Time, plan *SubscriptionPlan, endUnix int64) int64 {
	if plan == nil {
		return 0
	}
	period := NormalizeResetPeriod(plan.QuotaResetPeriod)
	if period == SubscriptionResetNever {
		return 0
	}
	var next time.Time
	switch period {
	case SubscriptionResetDaily:
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, 1)
	case SubscriptionResetWeekly:
		// Align to next Monday 00:00
		weekday := int(base.Weekday()) // Sunday=0
		// Convert to Monday=1..Sunday=7
		if weekday == 0 {
			weekday = 7
		}
		daysUntil := 8 - weekday
		next = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, base.Location()).
			AddDate(0, 0, daysUntil)
	case SubscriptionResetMonthly:
		// Align to first day of next month 00:00
		next = time.Date(base.Year(), base.Month(), 1, 0, 0, 0, 0, base.Location()).
			AddDate(0, 1, 0)
	case SubscriptionResetCustom:
		if plan.QuotaResetCustomSeconds <= 0 {
			return 0
		}
		next = base.Add(time.Duration(plan.QuotaResetCustomSeconds) * time.Second)
	default:
		return 0
	}
	if endUnix > 0 && next.Unix() > endUnix {
		return 0
	}
	return next.Unix()
}

func GetSubscriptionPlanById(id int) (*SubscriptionPlan, error) {
	return getSubscriptionPlanByIdTx(nil, id)
}

func getSubscriptionPlanByIdTx(tx *gorm.DB, id int) (*SubscriptionPlan, error) {
	if id <= 0 {
		return nil, errors.New("invalid plan id")
	}
	key := subscriptionPlanCacheKey(id)
	if tx == nil && key != "" {
		if cached, found, err := getSubscriptionPlanCache().Get(key); err == nil && found {
			cached.NormalizeDefaults()
			return &cached, nil
		}
	}
	var plan SubscriptionPlan
	query := DB
	if tx != nil {
		query = tx
	}
	if err := query.Where("id = ?", id).First(&plan).Error; err != nil {
		return nil, err
	}
	plan.NormalizeDefaults()
	if tx == nil {
		_ = getSubscriptionPlanCache().SetWithTTL(key, plan, subscriptionPlanCacheTTL())
	}
	return &plan, nil
}

func CountUserSubscriptionsByPlan(userId int, planId int) (int64, error) {
	if userId <= 0 || planId <= 0 {
		return 0, errors.New("invalid userId or planId")
	}
	var count int64
	if err := DB.Model(&UserSubscription{}).
		Where("user_id = ? AND plan_id = ?", userId, planId).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func getUserGroupByIdTx(tx *gorm.DB, userId int) (string, error) {
	if userId <= 0 {
		return "", errors.New("invalid userId")
	}
	if tx == nil {
		tx = DB
	}
	var group string
	if err := lockForUpdate(tx).Model(&User{}).Where("id = ?", userId).Select(commonGroupCol).Find(&group).Error; err != nil {
		return "", err
	}
	return group, nil
}

func downgradeUserGroupForSubscriptionTx(tx *gorm.DB, sub *UserSubscription, now int64) (string, error) {
	if tx == nil || sub == nil {
		return "", errors.New("invalid downgrade args")
	}
	downgradeGroup := strings.TrimSpace(sub.DowngradeGroup)
	upgradeGroup := strings.TrimSpace(sub.UpgradeGroup)
	// Nothing to do if neither an explicit downgrade target nor an upgrade snapshot exists.
	if downgradeGroup == "" && upgradeGroup == "" {
		return "", nil
	}
	currentGroup, err := getUserGroupByIdTx(tx, sub.UserId)
	if err != nil {
		return "", err
	}
	// If another active upgraded subscription exists, keep the current group.
	var activeSub UserSubscription
	activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND id <> ? AND upgrade_group <> ''",
		sub.UserId, "active", now, sub.Id).
		Order("end_time desc, id desc").
		Limit(1).
		Find(&activeSub)
	if activeQuery.Error != nil {
		return "", activeQuery.Error
	}
	if activeQuery.RowsAffected > 0 {
		return "", nil
	}
	// Determine the downgrade target: an explicit downgrade group takes precedence,
	// otherwise revert to the group held before purchase (legacy behavior).
	target := downgradeGroup
	if target == "" {
		// Legacy behavior: only revert when the subscription actually elevated the user.
		if currentGroup != upgradeGroup {
			return "", nil
		}
		target = strings.TrimSpace(sub.PrevUserGroup)
	}
	if target == "" || target == currentGroup {
		return "", nil
	}
	if err := tx.Model(&User{}).Where("id = ?", sub.UserId).
		Update("group", target).Error; err != nil {
		return "", err
	}
	return target, nil
}

// resolveExpiredSubscriptionDowngradeTarget resolves one complete expiry batch.
// A chain such as basic -> pro -> enterprise must return to basic only after
// every due link has expired; looking at only the latest expired row can leave
// the user stuck in the intermediate pro group. Ambiguous or incomplete chains
// return an empty target so expiry never overwrites a newer/manual group.
func resolveExpiredSubscriptionDowngradeTarget(subs []UserSubscription, currentGroup string) string {
	type explicitTarget struct {
		group   string
		endTime int64
		id      int
	}
	var latestExplicit explicitTarget
	for _, sub := range subs {
		target := strings.TrimSpace(sub.DowngradeGroup)
		if target == "" {
			continue
		}
		if latestExplicit.group == "" || sub.EndTime > latestExplicit.endTime || (sub.EndTime == latestExplicit.endTime && sub.Id > latestExplicit.id) {
			latestExplicit = explicitTarget{group: target, endTime: sub.EndTime, id: sub.Id}
		}
	}
	if latestExplicit.group != "" {
		return latestExplicit.group
	}

	prevToUpgrade := make(map[string]string)
	prevGroups := make(map[string]struct{})
	upgradeGroups := make(map[string]struct{})
	for _, sub := range subs {
		prev := strings.TrimSpace(sub.PrevUserGroup)
		upgrade := strings.TrimSpace(sub.UpgradeGroup)
		if prev == "" || upgrade == "" {
			continue
		}
		if existing, ok := prevToUpgrade[prev]; ok && existing != upgrade {
			return ""
		}
		prevToUpgrade[prev] = upgrade
		prevGroups[prev] = struct{}{}
		upgradeGroups[upgrade] = struct{}{}
	}
	if len(prevToUpgrade) == 0 {
		return ""
	}

	baseGroup := ""
	for prev := range prevGroups {
		if _, ok := upgradeGroups[prev]; !ok {
			if baseGroup != "" {
				return ""
			}
			baseGroup = prev
		}
	}
	terminalGroup := ""
	for upgrade := range upgradeGroups {
		if _, ok := prevGroups[upgrade]; !ok {
			if terminalGroup != "" {
				return ""
			}
			terminalGroup = upgrade
		}
	}
	if baseGroup == "" || terminalGroup == "" || currentGroup != terminalGroup {
		return ""
	}
	return baseGroup
}

type SubscriptionPaymentSnapshot struct {
	AmountMicros int64
	Currency     string
	ProductId    string
}

func normalizeSubscriptionPaymentCurrency(currency string) (string, error) {
	return NormalizePaymentCurrency(currency)
}

// NewSubscriptionPaymentFromMajorUnits parses an exact decimal amount into
// millionths of the major currency unit. More than six fractional digits are
// rejected instead of rounded.
func NewSubscriptionPaymentFromMajorUnits(amount, currency string) (SubscriptionPaymentSnapshot, error) {
	normalizedCurrency, err := normalizeSubscriptionPaymentCurrency(currency)
	if err != nil {
		return SubscriptionPaymentSnapshot{}, err
	}
	amount = strings.TrimSpace(amount)
	if len(amount) == 0 || len(amount) > 32 {
		return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
	}
	parts := strings.Split(amount, ".")
	if len(parts) > 2 || len(parts[0]) == 0 || (len(parts) == 2 && (len(parts[1]) == 0 || len(parts[1]) > 6)) {
		return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
	}
	for _, part := range parts {
		for _, character := range part {
			if character < '0' || character > '9' {
				return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
			}
		}
	}
	value, err := decimal.NewFromString(amount)
	if err != nil || !value.IsPositive() {
		return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
	}
	scaled := value.Shift(6)
	if !scaled.Equal(scaled.Truncate(0)) || scaled.GreaterThan(decimal.NewFromInt(math.MaxInt64)) {
		return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
	}
	return SubscriptionPaymentSnapshot{AmountMicros: scaled.IntPart(), Currency: normalizedCurrency}, nil
}

// NewSubscriptionPaymentFromMinorUnits converts the ISO-4217 minor units
// returned by Stripe and Creem into the shared six-decimal representation.
func NewSubscriptionPaymentFromMinorUnits(amount int64, currency string) (SubscriptionPaymentSnapshot, error) {
	normalizedCurrency, err := normalizeSubscriptionPaymentCurrency(currency)
	if err != nil {
		return SubscriptionPaymentSnapshot{}, err
	}
	minorDigits := 2
	switch normalizedCurrency {
	case "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF":
		minorDigits = 0
	case "BHD", "JOD", "KWD", "OMR", "TND":
		minorDigits = 3
	}
	multiplier := int64(1)
	for digits := minorDigits; digits < 6; digits++ {
		multiplier *= 10
	}
	if amount <= 0 || amount > math.MaxInt64/multiplier {
		return SubscriptionPaymentSnapshot{}, errors.New("invalid subscription payment amount")
	}
	return SubscriptionPaymentSnapshot{AmountMicros: amount * multiplier, Currency: normalizedCurrency}, nil
}

func validateSubscriptionPaymentSnapshot(payment SubscriptionPaymentSnapshot) error {
	if payment.AmountMicros <= 0 {
		return errors.New("invalid subscription payment amount")
	}
	normalizedCurrency, err := normalizeSubscriptionPaymentCurrency(payment.Currency)
	if err != nil || normalizedCurrency != payment.Currency {
		return errors.New("invalid subscription payment currency")
	}
	return nil
}

// CreateUserSubscriptionFromPlanTx creates a subscription while enforcing the
// plan purchase limit for both paid and non-paid sources.
func CreateUserSubscriptionFromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string, payment *SubscriptionPaymentSnapshot) (*UserSubscription, error) {
	return createUserSubscriptionFromPlanTx(tx, userId, plan, source, payment, 0)
}

// createUserSubscriptionFromPlanTx treats reservationOrderId as the pending
// checkout being converted into a subscription. It excludes that row from
// pending reservations while retaining every other payable order in the
// limit calculation.
func createUserSubscriptionFromPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, source string, payment *SubscriptionPaymentSnapshot, reservationOrderId int) (*UserSubscription, error) {
	if tx == nil {
		return nil, errors.New("tx is nil")
	}
	if plan == nil || plan.Id == 0 {
		return nil, errors.New("invalid plan")
	}
	if err := validateSubscriptionPlanEntitlements(plan); err != nil {
		return nil, err
	}
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	paidAmountMicros := int64(0)
	paidCurrency := ""
	invoiceEligible := false
	verifiedPaidOrder := false
	if payment != nil {
		if err := validateSubscriptionPaymentSnapshot(*payment); err != nil {
			return nil, err
		}
		if source != "order" && source != "redemption" {
			return nil, errors.New("subscription source cannot carry a payment snapshot")
		}
		paidAmountMicros = payment.AmountMicros
		paidCurrency = payment.Currency
		invoiceEligible = true
		verifiedPaidOrder = source == "order"
	}
	// Serialize subscription creation per user so concurrent payment callbacks
	// and non-payment grants cannot both pass MaxPurchasePerUser before either
	// row is inserted.
	if err := lockSubscriptionUserTx(tx, userId); err != nil {
		return nil, err
	}
	if verifiedPaidOrder {
		if plan.MaxPurchasePerUser > 0 {
			var count int64
			if err := tx.Model(&UserSubscription{}).
				Where("user_id = ? AND plan_id = ?", userId, plan.Id).
				Count(&count).Error; err != nil {
				return nil, err
			}
			// Legacy deployments may already contain too many pending orders.
			// Let the first verified callback consume the remaining slot, but
			// never create a row once the snapshotted limit has been reached.
			if count >= int64(plan.MaxPurchasePerUser) {
				return nil, ErrSubscriptionPurchaseLimit
			}
		}
	} else if err := ensureSubscriptionReservationTx(tx, userId, plan); err != nil {
		return nil, err
	}
	nowUnix := getDBTimestamp(tx)
	now := time.Unix(nowUnix, 0)
	endUnix, err := calcPlanEndTime(now, plan)
	if err != nil {
		return nil, err
	}
	resetBase := now
	nextReset := calcNextResetTime(resetBase, plan, endUnix)
	lastReset := int64(0)
	if nextReset > 0 {
		lastReset = now.Unix()
	}
	upgradeGroup := strings.TrimSpace(plan.UpgradeGroup)
	prevGroup := ""
	if upgradeGroup != "" {
		currentGroup, err := getUserGroupByIdTx(tx, userId)
		if err != nil {
			return nil, err
		}
		if currentGroup != upgradeGroup {
			prevGroup = currentGroup
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", upgradeGroup).Error; err != nil {
				return nil, err
			}
		}
	}
	allowWalletOverflow := true
	if plan.AllowWalletOverflow != nil {
		allowWalletOverflow = *plan.AllowWalletOverflow
	}
	sub := &UserSubscription{
		UserId:              userId,
		PlanId:              plan.Id,
		AmountTotal:         plan.TotalAmount,
		AmountUsed:          0,
		StartTime:           now.Unix(),
		EndTime:             endUnix,
		Status:              "active",
		Source:              source,
		LastResetTime:       lastReset,
		NextResetTime:       nextReset,
		UpgradeGroup:        upgradeGroup,
		PrevUserGroup:       prevGroup,
		DowngradeGroup:      strings.TrimSpace(plan.DowngradeGroup),
		AllowWalletOverflow: allowWalletOverflow,
		InvoiceEligible:     invoiceEligible,
		PaidAmountMicros:    paidAmountMicros,
		PaidCurrency:        paidCurrency,
		PlanTitleSnapshot:   strings.TrimSpace(plan.Title),
		CreatedAt:           common.GetTimestamp(),
		UpdatedAt:           common.GetTimestamp(),
	}
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	return sub, nil
}

func refreshSubscriptionUserGroupCache(userId int, operation string) {
	if err := RefreshUserGroupCache(userId); err != nil {
		common.SysError(fmt.Sprintf("failed to refresh user group cache after %s for user %d: %v", operation, userId, err))
	}
}

// Complete a subscription order (idempotent). Creates a UserSubscription snapshot from the plan.
// expectedPaymentProvider guards against cross-gateway callback attacks (empty skips the check).
// actualPaymentMethod updates the order's PaymentMethod to reflect the real payment type used (empty skips update).
func CompleteSubscriptionOrder(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string, payment SubscriptionPaymentSnapshot) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	if err := validateSubscriptionPaymentSnapshot(payment); err != nil {
		return err
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var owner SubscriptionOrder
	if err := DB.Select("user_id").Where(refCol+" = ?", tradeNo).First(&owner).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrSubscriptionOrderNotFound
		}
		return err
	}
	var logUserId int
	var logPlanTitle string
	var logPaidAmountMicros int64
	var logPaidCurrency string
	var logPaymentMethod string
	var logExpectedAmountMicros int64
	var logExpectedCurrency string
	var upgradeGroup string
	var creemExpectationMismatch bool
	var fulfillmentPending bool
	var newlyRecordedPayment bool
	err := runSubscriptionTransaction(func(tx *gorm.DB) error {
		fulfillmentPending = false
		newlyRecordedPayment = false
		if err := lockSubscriptionUserTx(tx, owner.UserId); err != nil {
			return err
		}
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubscriptionOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == common.TopUpStatusSuccess {
			if order.PaymentProvider != PaymentProviderWechat {
				// Preserve the established same-provider idempotency contract for
				// existing gateways. WeChat is stricter because its notification and
				// active-query paths share one exact fixed-point snapshot.
				return nil
			}
			paidCurrency, normalizeErr := normalizeSubscriptionPaymentCurrency(order.PaidCurrency)
			if normalizeErr != nil || paidCurrency != order.PaidCurrency ||
				order.PaidAmountMicros != payment.AmountMicros || order.PaidCurrency != payment.Currency {
				return ErrSubscriptionPaymentMismatch
			}
			return nil
		}
		if order.Status != common.TopUpStatusPending {
			return ErrSubscriptionOrderStatusInvalid
		}
		if order.UserId != owner.UserId {
			return ErrSubscriptionOrderStatusInvalid
		}
		if order.ExpectedAmountMicros <= 0 {
			return errors.New("subscription order has no reliable payment snapshot")
		}
		expectedCurrency := ""
		if order.ExpectedCurrency != "" {
			normalizedCurrency, normalizeErr := normalizeSubscriptionPaymentCurrency(order.ExpectedCurrency)
			if normalizeErr != nil {
				return errors.New("subscription order has no reliable payment snapshot")
			}
			expectedCurrency = normalizedCurrency
		} else if order.PaymentProvider != PaymentProviderCreem {
			return errors.New("subscription order has no reliable payment currency")
		}
		plan, err := subscriptionPlanForOrderTx(tx, &order)
		if err != nil {
			return err
		}
		creemProductMatches := false
		if order.PaymentProvider == PaymentProviderCreem {
			expectedProductId := strings.TrimSpace(plan.CreemProductId)
			actualProductId := strings.TrimSpace(payment.ProductId)
			if expectedProductId == "" || actualProductId == "" || actualProductId != expectedProductId {
				return ErrSubscriptionPaymentMismatch
			}
			creemProductMatches = true
		}
		currencyMismatch := expectedCurrency != "" && payment.Currency != expectedCurrency
		amountMismatch := payment.AmountMicros < order.ExpectedAmountMicros
		if order.PaymentProvider == PaymentProviderWechat {
			amountMismatch = payment.AmountMicros != order.ExpectedAmountMicros
		}
		// Creem's external product controls both price and currency. Once its
		// signed callback matches the exact snapshotted product, the verified
		// payment must be fulfilled even if local display settings drifted.
		if (currencyMismatch || amountMismatch) && !creemProductMatches {
			return ErrSubscriptionPaymentMismatch
		}
		if order.PaidAmountMicros > 0 &&
			(order.PaidAmountMicros != payment.AmountMicros || order.PaidCurrency != payment.Currency) {
			return ErrSubscriptionPaymentMismatch
		}
		creemExpectationMismatch = creemProductMatches &&
			(currencyMismatch || payment.AmountMicros != order.ExpectedAmountMicros)
		logUserId = order.UserId
		logPlanTitle = plan.Title
		if !plan.Enabled {
			// still allow completion for already purchased orders
		}
		subscription, createErr := CreateUserSubscriptionFromPlanTx(tx, order.UserId, plan, "order", &payment)
		if createErr != nil {
			if !errors.Is(createErr, ErrSubscriptionPurchaseLimit) {
				return createErr
			}
			// The gateway has already confirmed payment, so preserve that fact
			// while leaving the order pending. A later authenticated callback can
			// fulfill it after an administrator resolves the conflicting legacy
			// subscription; no successful order is recorded without entitlement.
			fulfillmentPending = true
			newlyRecordedPayment = order.PaidAmountMicros == 0
			order.PaidAmountMicros = payment.AmountMicros
			order.PaidCurrency = payment.Currency
			order.Money = decimal.NewFromInt(payment.AmountMicros).Shift(-6).InexactFloat64()
			if providerPayload != "" {
				order.ProviderPayload = providerPayload
			}
			if actualPaymentMethod != "" && order.PaymentMethod != actualPaymentMethod {
				order.PaymentMethod = actualPaymentMethod
			}
			logPaidAmountMicros = payment.AmountMicros
			logPaidCurrency = payment.Currency
			logPaymentMethod = order.PaymentMethod
			logExpectedAmountMicros = order.ExpectedAmountMicros
			logExpectedCurrency = order.ExpectedCurrency
			return tx.Save(&order).Error
		}
		if subscription != nil && subscription.PrevUserGroup != "" {
			upgradeGroup = strings.TrimSpace(subscription.UpgradeGroup)
		}
		upgradeGroup = strings.TrimSpace(plan.UpgradeGroup)
		order.Status = common.TopUpStatusSuccess
		order.CompleteTime = common.GetTimestamp()
		order.PaidAmountMicros = payment.AmountMicros
		order.PaidCurrency = payment.Currency
		order.Money = decimal.NewFromInt(payment.AmountMicros).Shift(-6).InexactFloat64()
		if providerPayload != "" {
			order.ProviderPayload = providerPayload
		}
		if actualPaymentMethod != "" && order.PaymentMethod != actualPaymentMethod {
			order.PaymentMethod = actualPaymentMethod
		}
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		if err := upsertSubscriptionTopUpTx(tx, &order); err != nil {
			return err
		}
		logUserId = order.UserId
		logPlanTitle = plan.Title
		logPaidAmountMicros = payment.AmountMicros
		logPaidCurrency = payment.Currency
		logPaymentMethod = order.PaymentMethod
		logExpectedAmountMicros = order.ExpectedAmountMicros
		logExpectedCurrency = order.ExpectedCurrency
		return nil
	})
	if err != nil {
		return err
	}
	if fulfillmentPending {
		if newlyRecordedPayment {
			paidAmount := decimal.NewFromInt(logPaidAmountMicros).Shift(-6).StringFixed(6)
			common.SysError(fmt.Sprintf(
				"paid subscription order is waiting for purchase-limit resolution: trade_no=%s user_id=%d plan=%s paid=%s %s",
				tradeNo, logUserId, logPlanTitle, paidAmount, logPaidCurrency,
			))
			RecordLog(logUserId, LogTypeTopup, fmt.Sprintf(
				"订阅付款已确认，套餐 %s 因购买上限暂未生效，请联系管理员处理", logPlanTitle,
			))
		}
		return ErrSubscriptionPurchaseLimit
	}
	if upgradeGroup != "" && logUserId > 0 {
		refreshSubscriptionUserGroupCache(logUserId, "subscription payment completion")
	}
	if creemExpectationMismatch {
		common.SysError(fmt.Sprintf(
			"Creem subscription payment differs from local order expectation: trade_no=%s expected_amount_micros=%d actual_amount_micros=%d expected_currency=%s actual_currency=%s",
			tradeNo, logExpectedAmountMicros, logPaidAmountMicros, logExpectedCurrency, logPaidCurrency,
		))
	}
	if logUserId > 0 {
		paidAmount := decimal.NewFromInt(logPaidAmountMicros).Shift(-6).StringFixed(6)
		msg := fmt.Sprintf("订阅购买成功，套餐: %s，支付金额: %s %s，支付方式: %s", logPlanTitle, paidAmount, logPaidCurrency, logPaymentMethod)
		RecordLog(logUserId, LogTypeTopup, msg)
	}
	return nil
}

func upsertSubscriptionTopUpTx(tx *gorm.DB, order *SubscriptionOrder) error {
	if tx == nil || order == nil {
		return errors.New("invalid subscription order")
	}
	now := common.GetTimestamp()
	var topup TopUp
	if err := tx.Where("trade_no = ?", order.TradeNo).First(&topup).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			topup = TopUp{
				UserId:          order.UserId,
				Amount:          0,
				Money:           order.Money,
				TradeNo:         order.TradeNo,
				PaymentMethod:   order.PaymentMethod,
				PaymentProvider: order.PaymentProvider,
				Source:          TopUpSourceSubscription,
				Currency:        order.PaidCurrency,
				CreateTime:      order.CreateTime,
				CompleteTime:    now,
				Status:          common.TopUpStatusSuccess,
			}
			if order.PaymentProvider == PaymentProviderWechat {
				topup.ExpectedAmountMicros = order.PaidAmountMicros
				topup.ExpectedCurrency = order.PaidCurrency
			}
			return tx.Create(&topup).Error
		}
		return err
	}
	topup.Money = order.Money
	topup.PaymentProvider = order.PaymentProvider
	topup.Source = TopUpSourceSubscription
	topup.Currency = order.PaidCurrency
	if order.PaymentProvider == PaymentProviderWechat {
		topup.ExpectedAmountMicros = order.PaidAmountMicros
		topup.ExpectedCurrency = order.PaidCurrency
	}
	if topup.PaymentMethod == "" {
		topup.PaymentMethod = order.PaymentMethod
	} else if topup.PaymentMethod != order.PaymentMethod {
		return ErrPaymentMethodMismatch
	}
	if topup.CreateTime == 0 {
		topup.CreateTime = order.CreateTime
	}
	topup.CompleteTime = now
	topup.Status = common.TopUpStatusSuccess
	return tx.Save(&topup).Error
}

func updatePendingSubscriptionOrderStatus(tradeNo string, expectedPaymentProvider string, targetStatus string, strictWechatTransition bool) error {
	if tradeNo == "" {
		return errors.New("tradeNo is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var owner SubscriptionOrder
	if err := DB.Select("user_id").Where(refCol+" = ?", tradeNo).First(&owner).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrSubscriptionOrderNotFound
		}
		return err
	}
	return runSubscriptionTransaction(func(tx *gorm.DB) error {
		if err := lockSubscriptionUserTx(tx, owner.UserId); err != nil {
			return err
		}
		var order SubscriptionOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrSubscriptionOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == targetStatus {
			return nil
		}
		if strictWechatTransition {
			if order.Status != common.TopUpStatusPending || order.PaidAmountMicros > 0 || order.PaidCurrency != "" {
				return ErrSubscriptionOrderStatusInvalid
			}
		} else if order.Status != common.TopUpStatusPending {
			return nil
		}
		order.Status = targetStatus
		order.CompleteTime = common.GetTimestamp()
		return tx.Save(&order).Error
	})
}

// UpdatePendingWechatSubscriptionOrderStatus applies an authenticated WeChat
// terminal state without allowing a paid or completed order to move backward.
func UpdatePendingWechatSubscriptionOrderStatus(tradeNo string, targetStatus string) error {
	if targetStatus != common.TopUpStatusFailed && targetStatus != common.TopUpStatusExpired {
		return ErrSubscriptionOrderStatusInvalid
	}
	return updatePendingSubscriptionOrderStatus(tradeNo, PaymentProviderWechat, targetStatus, true)
}

// ExpireSubscriptionOrder preserves the cleanup contract used by the existing
// subscription gateways.
func ExpireSubscriptionOrder(tradeNo string, expectedPaymentProvider string) error {
	return updatePendingSubscriptionOrderStatus(tradeNo, expectedPaymentProvider, common.TopUpStatusExpired, false)
}

// Admin bind (no payment). Creates a UserSubscription from a plan.
func AdminBindSubscription(userId int, planId int, sourceNote string) (string, error) {
	if userId <= 0 || planId <= 0 {
		return "", errors.New("invalid userId or planId")
	}
	var plan *SubscriptionPlan
	groupChanged := false
	err := runSubscriptionTransaction(func(tx *gorm.DB) error {
		if err := lockSubscriptionUserTx(tx, userId); err != nil {
			return err
		}
		var err error
		plan, err = getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		subscription, createErr := CreateUserSubscriptionFromPlanTx(tx, userId, plan, "admin", nil)
		if createErr == nil {
			groupChanged = subscription != nil && subscription.PrevUserGroup != ""
		}
		return createErr
	})
	if err != nil {
		return "", err
	}
	if groupChanged {
		refreshSubscriptionUserGroupCache(userId, "admin subscription creation")
		return fmt.Sprintf("用户分组将升级到 %s", plan.UpgradeGroup), nil
	}
	return "", nil
}

func calcSubscriptionBalanceQuota(priceAmount float64) (int, error) {
	if math.IsNaN(priceAmount) || math.IsInf(priceAmount, 0) {
		return 0, errors.New("invalid subscription price")
	}
	if priceAmount <= 0 {
		return 0, nil
	}
	if math.IsNaN(common.QuotaPerUnit) || math.IsInf(common.QuotaPerUnit, 0) || common.QuotaPerUnit <= 0 {
		return 0, errors.New("invalid quota unit")
	}
	quota := decimal.NewFromFloat(priceAmount).
		Mul(decimal.NewFromFloat(common.QuotaPerUnit)).
		Ceil()
	return common.WalletQuotaFromDecimalStrict(quota)
}

// PurchaseSubscriptionWithBalance atomically exchanges wallet quota for a
// subscription. It intentionally carries no payment snapshot, so the purchase
// is auditable in billing history but is never treated as invoiceable payment.
func PurchaseSubscriptionWithBalance(userId int, planId int) error {
	if !operation_setting.GetPaymentSetting().BalanceSubscriptionEnabled {
		return ErrSubscriptionBalancePaymentDisabled
	}
	if userId <= 0 || planId <= 0 {
		return errors.New("invalid userId or planId")
	}

	var logPlanTitle string
	var logMoney float64
	var chargedQuota int
	var upgradeGroup string
	err := runSubscriptionTransaction(func(tx *gorm.DB) error {
		if err := lockSubscriptionUserTx(tx, userId); err != nil {
			return err
		}
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		if !plan.Enabled {
			return errors.New("subscription plan is not enabled")
		}
		if plan.PriceAmount < 0 {
			return errors.New("subscription price cannot be negative")
		}
		requiredQuota, err := calcSubscriptionBalanceQuota(plan.PriceAmount)
		if err != nil {
			return err
		}
		if requiredQuota > 0 {
			result := tx.Model(&User{}).
				Where("id = ? AND quota >= ?", userId, requiredQuota).
				UpdateColumn("quota", gorm.Expr("quota - ?", requiredQuota))
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrSubscriptionInsufficientBalance
			}
		}

		subscription, err := CreateUserSubscriptionFromPlanTx(tx, userId, plan, PaymentMethodBalance, nil)
		if err != nil {
			return err
		}

		now := common.GetTimestamp()
		order := &SubscriptionOrder{
			UserId:          userId,
			PlanId:          plan.Id,
			Money:           plan.PriceAmount,
			TradeNo:         fmt.Sprintf("SUBBALUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().UnixNano()),
			PaymentMethod:   PaymentMethodBalance,
			PaymentProvider: PaymentProviderBalance,
			Status:          common.TopUpStatusSuccess,
			CreateTime:      now,
			CompleteTime:    now,
			ProviderPayload: fmt.Sprintf("charged_quota=%d", requiredQuota),
		}
		if err := tx.Create(order).Error; err != nil {
			return err
		}
		if err := upsertSubscriptionTopUpTx(tx, order); err != nil {
			return err
		}

		logPlanTitle = plan.Title
		logMoney = plan.PriceAmount
		chargedQuota = requiredQuota
		if subscription != nil && subscription.PrevUserGroup != "" {
			upgradeGroup = strings.TrimSpace(subscription.UpgradeGroup)
		}
		return nil
	})
	if err != nil {
		return err
	}

	if chargedQuota > 0 {
		if err := cacheDecrUserQuota(userId, int64(chargedQuota)); err != nil {
			common.SysLog("failed to decrease user quota cache after subscription balance purchase: " + err.Error())
		}
	}
	if upgradeGroup != "" {
		refreshSubscriptionUserGroupCache(userId, "subscription balance purchase")
	}
	RecordLog(userId, LogTypeTopup, fmt.Sprintf(
		"使用余额购买订阅成功，套餐: %s，标价: %.2f，扣除额度: %d",
		logPlanTitle, logMoney, chargedQuota,
	))
	return nil
}

// GetAllActiveUserSubscriptions returns all active subscriptions for a user.
func GetAllActiveUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var subs []UserSubscription
	err := DB.Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

// HasActiveUserSubscription returns whether the user has any active subscription.
// This is a lightweight existence check to avoid heavy pre-consume transactions.
func HasActiveUserSubscription(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var sub UserSubscription
	result := DB.Select("id").
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
		Limit(1).Find(&sub)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected > 0, nil
}

// UserActiveSubscriptionsAllowWalletOverflow returns whether wallet balance may be used
// after the user's subscription quota is exhausted. A single active subscription that
// disallows wallet overflow (allow_wallet_overflow = false) blocks the fallback.
func UserActiveSubscriptionsAllowWalletOverflow(userId int) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	now := common.GetTimestamp()
	var sub UserSubscription
	result := DB.Select("id").
		Where("user_id = ? AND status = ? AND end_time > ? AND allow_wallet_overflow = ?",
			userId, "active", now, false).
		Limit(1).Find(&sub)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected == 0, nil
}

// GetAllUserSubscriptions returns all subscriptions (active and expired) for a user.
func GetAllUserSubscriptions(userId int) ([]SubscriptionSummary, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	var subs []UserSubscription
	err := DB.Where("user_id = ?", userId).
		Order("end_time desc, id desc").
		Find(&subs).Error
	if err != nil {
		return nil, err
	}
	return buildSubscriptionSummaries(subs), nil
}

func buildSubscriptionSummaries(subs []UserSubscription) []SubscriptionSummary {
	if len(subs) == 0 {
		return []SubscriptionSummary{}
	}
	result := make([]SubscriptionSummary, 0, len(subs))
	for _, sub := range subs {
		subCopy := sub
		result = append(result, SubscriptionSummary{
			Subscription: &subCopy,
		})
	}
	return result
}

// AdminInvalidateUserSubscription marks a user subscription as cancelled and ends it immediately.
func AdminInvalidateUserSubscription(userSubscriptionId int) (string, error) {
	if userSubscriptionId <= 0 {
		return "", errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).
			Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		userId = sub.UserId
		if err := tx.Model(&sub).Updates(map[string]interface{}{
			"status":     "cancelled",
			"end_time":   now,
			"updated_at": now,
		}).Error; err != nil {
			return err
		}
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if cacheGroup != "" && userId > 0 {
		refreshSubscriptionUserGroupCache(userId, "admin subscription update")
	}
	if downgradeGroup != "" {
		return fmt.Sprintf("用户分组将回退到 %s", downgradeGroup), nil
	}
	return "", nil
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(userSubscriptionId int) (string, error) {
	if userSubscriptionId <= 0 {
		return "", errors.New("invalid userSubscriptionId")
	}
	now := common.GetTimestamp()
	cacheGroup := ""
	downgradeGroup := ""
	var userId int
	err := DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).
			Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
			return err
		}
		userId = sub.UserId
		target, err := downgradeUserGroupForSubscriptionTx(tx, &sub, now)
		if err != nil {
			return err
		}
		if target != "" {
			cacheGroup = target
			downgradeGroup = target
		}
		if err := tx.Where("id = ?", userSubscriptionId).Delete(&UserSubscription{}).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if cacheGroup != "" && userId > 0 {
		refreshSubscriptionUserGroupCache(userId, "admin subscription deletion")
	}
	if downgradeGroup != "" {
		return fmt.Sprintf("用户分组将回退到 %s", downgradeGroup), nil
	}
	return "", nil
}

func resetUserSubscriptionTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64, advanceResetTime bool) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	sub.AmountUsed = 0
	if advanceResetTime {
		nextReset := calcNextResetTime(time.Unix(now, 0), plan, sub.EndTime)
		sub.NextResetTime = nextReset
		if nextReset > 0 {
			sub.LastResetTime = now
		} else {
			sub.LastResetTime = 0
		}
	}
	return tx.Save(sub).Error
}

func buildSubscriptionResetResult(plan *SubscriptionPlan, subs []UserSubscription, advanceResetTime bool) *SubscriptionResetResult {
	userIds := make([]int, 0, len(subs))
	seenUsers := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if _, ok := seenUsers[sub.UserId]; ok {
			continue
		}
		seenUsers[sub.UserId] = struct{}{}
		userIds = append(userIds, sub.UserId)
	}
	return &SubscriptionResetResult{
		PlanId:           plan.Id,
		MatchedCount:     len(subs),
		ResetCount:       len(subs),
		UserCount:        len(userIds),
		AdvanceResetTime: advanceResetTime,
		PlanTitle:        plan.Title,
		AffectedUserIds:  userIds,
	}
}

func adminResetUserSubscriptionsByPlanTx(tx *gorm.DB, userId int, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("user_id = ? AND plan_id = ? AND status = ? AND end_time > ?", userId, plan.Id, "active", now).
		Order("end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	if len(subs) == 0 {
		return nil, errors.New("该用户没有有效的此套餐订阅")
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func adminResetPlanSubscriptionsTx(tx *gorm.DB, plan *SubscriptionPlan, now int64, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if tx == nil || plan == nil {
		return nil, errors.New("invalid reset args")
	}
	var subs []UserSubscription
	if err := lockForUpdate(tx).
		Where("plan_id = ? AND status = ? AND end_time > ?", plan.Id, "active", now).
		Order("user_id asc, end_time asc, id asc").
		Find(&subs).Error; err != nil {
		return nil, err
	}
	for i := range subs {
		if err := resetUserSubscriptionTx(tx, &subs[i], plan, now, advanceResetTime); err != nil {
			return nil, err
		}
	}
	return buildSubscriptionResetResult(plan, subs, advanceResetTime), nil
}

func AdminResetUserSubscriptionsByPlan(userId int, planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("invalid userId or planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetUserSubscriptionsByPlanTx(tx, userId, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func AdminResetPlanSubscriptions(planId int, advanceResetTime bool) (*SubscriptionResetResult, error) {
	if planId <= 0 {
		return nil, errors.New("invalid planId")
	}
	var result *SubscriptionResetResult
	now := GetDBTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		plan, err := getSubscriptionPlanByIdTx(tx, planId)
		if err != nil {
			return err
		}
		result, err = adminResetPlanSubscriptionsTx(tx, plan, now, advanceResetTime)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

type SubscriptionPreConsumeResult struct {
	UserSubscriptionId int
	PreConsumed        int64
	AmountTotal        int64
	AmountUsedBefore   int64
	AmountUsedAfter    int64
}

// ExpireDueSubscriptions marks expired subscriptions and handles group downgrade.
func ExpireDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("status = ? AND end_time > 0 AND end_time <= ?", "active", now).
		Order("end_time asc, id asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	expiredCount := 0
	userIds := make(map[int]struct{}, len(subs))
	for _, sub := range subs {
		if sub.UserId > 0 {
			userIds[sub.UserId] = struct{}{}
		}
	}
	for userId := range userIds {
		cacheGroup := ""
		userExpiredCount := 0
		err := runSubscriptionTransaction(func(tx *gorm.DB) error {
			cacheGroup = ""
			userExpiredCount = 0
			var dueSubs []UserSubscription
			if err := tx.Where("user_id = ? AND status = ? AND end_time > 0 AND end_time <= ?", userId, "active", now).
				Order("end_time asc, id asc").
				Find(&dueSubs).Error; err != nil {
				return err
			}
			if len(dueSubs) == 0 {
				return nil
			}
			res := tx.Model(&UserSubscription{}).
				Where("user_id = ? AND status = ? AND end_time > 0 AND end_time <= ?", userId, "active", now).
				Updates(map[string]interface{}{
					"status":     "expired",
					"updated_at": common.GetTimestamp(),
				})
			if res.Error != nil {
				return res.Error
			}
			userExpiredCount = int(res.RowsAffected)

			// If there's an active upgraded subscription, keep current group.
			var activeSub UserSubscription
			activeQuery := tx.Where("user_id = ? AND status = ? AND end_time > ? AND upgrade_group <> ''",
				userId, "active", now).
				Order("end_time desc, id desc").
				Limit(1).
				Find(&activeSub)
			if activeQuery.Error != nil {
				return activeQuery.Error
			}
			if activeQuery.RowsAffected > 0 {
				return nil
			}

			currentGroup, err := getUserGroupByIdTx(tx, userId)
			if err != nil {
				return err
			}
			target := resolveExpiredSubscriptionDowngradeTarget(dueSubs, currentGroup)
			if target == "" || target == currentGroup {
				return nil
			}
			if err := tx.Model(&User{}).Where("id = ?", userId).
				Update("group", target).Error; err != nil {
				return err
			}
			cacheGroup = target
			return nil
		})
		if err != nil {
			return expiredCount, err
		}
		expiredCount += userExpiredCount
		if cacheGroup != "" {
			refreshSubscriptionUserGroupCache(userId, "subscription expiration")
		}
	}
	return expiredCount, nil
}

// SubscriptionPreConsumeRecord stores idempotent pre-consume operations per request.
type SubscriptionPreConsumeRecord struct {
	Id                 int    `json:"id"`
	RequestId          string `json:"request_id" gorm:"type:varchar(64);uniqueIndex"`
	UserId             int    `json:"user_id" gorm:"index"`
	UserSubscriptionId int    `json:"user_subscription_id" gorm:"index"`
	PreConsumed        int64  `json:"pre_consumed" gorm:"type:bigint;not null;default:0"`
	Status             string `json:"status" gorm:"type:varchar(32);index"` // consumed/refunded
	CreatedAt          int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt          int64  `json:"updated_at" gorm:"bigint;index"`
}

func (r *SubscriptionPreConsumeRecord) BeforeCreate(tx *gorm.DB) error {
	now := common.GetTimestamp()
	r.CreatedAt = now
	r.UpdatedAt = now
	return nil
}

func (r *SubscriptionPreConsumeRecord) BeforeUpdate(tx *gorm.DB) error {
	r.UpdatedAt = common.GetTimestamp()
	return nil
}

func maybeResetUserSubscriptionWithPlanTx(tx *gorm.DB, sub *UserSubscription, plan *SubscriptionPlan, now int64) error {
	if tx == nil || sub == nil || plan == nil {
		return errors.New("invalid reset args")
	}
	if sub.NextResetTime > 0 && sub.NextResetTime > now {
		return nil
	}
	if NormalizeResetPeriod(plan.QuotaResetPeriod) == SubscriptionResetNever {
		return nil
	}
	baseUnix := sub.LastResetTime
	if baseUnix <= 0 {
		baseUnix = sub.StartTime
	}
	base := time.Unix(baseUnix, 0)
	next := calcNextResetTime(base, plan, sub.EndTime)
	advanced := false
	for next > 0 && next <= now {
		advanced = true
		base = time.Unix(next, 0)
		next = calcNextResetTime(base, plan, sub.EndTime)
	}
	if !advanced {
		if sub.NextResetTime == 0 && next > 0 {
			sub.NextResetTime = next
			sub.LastResetTime = base.Unix()
			return tx.Save(sub).Error
		}
		return nil
	}
	sub.AmountUsed = 0
	sub.LastResetTime = base.Unix()
	sub.NextResetTime = next
	return tx.Save(sub).Error
}

// PreConsumeUserSubscription pre-consumes from any active subscription total quota.
func PreConsumeUserSubscription(requestId string, userId int, modelName string, quotaType int, amount int64) (*SubscriptionPreConsumeResult, error) {
	if userId <= 0 {
		return nil, errors.New("invalid userId")
	}
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if amount <= 0 {
		return nil, errors.New("amount must be > 0")
	}
	if amount > int64(common.MaxQuota) {
		return nil, errors.New("amount exceeds single-request quota limit")
	}
	now := GetDBTimestamp()

	returnValue := &SubscriptionPreConsumeResult{}

	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing SubscriptionPreConsumeRecord
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.Status == "refunded" {
				return errors.New("subscription pre-consume already refunded")
			}
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.UserSubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = existing.PreConsumed
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = sub.AmountUsed
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}

		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return errors.New("no active subscription")
		}
		if len(subs) == 0 {
			return errors.New("no active subscription")
		}
		for _, candidate := range subs {
			sub := candidate
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &sub, plan, now); err != nil {
				return err
			}
			usedBefore := sub.AmountUsed
			if usedBefore < 0 || sub.AmountTotal < 0 {
				return errors.New("subscription quota state is invalid")
			}
			if usedBefore > math.MaxInt64-amount {
				return errors.New("subscription used quota overflow")
			}
			if sub.AmountTotal > 0 {
				remain := sub.AmountTotal - usedBefore
				if remain < amount {
					continue
				}
			}
			record := &SubscriptionPreConsumeRecord{
				RequestId:          requestId,
				UserId:             userId,
				UserSubscriptionId: sub.Id,
				PreConsumed:        amount,
				Status:             "consumed",
			}
			if err := tx.Create(record).Error; err != nil {
				var dup SubscriptionPreConsumeRecord
				if err2 := tx.Where("request_id = ?", requestId).First(&dup).Error; err2 == nil {
					if dup.Status == "refunded" {
						return errors.New("subscription pre-consume already refunded")
					}
					returnValue.UserSubscriptionId = sub.Id
					returnValue.PreConsumed = dup.PreConsumed
					returnValue.AmountTotal = sub.AmountTotal
					returnValue.AmountUsedBefore = sub.AmountUsed
					returnValue.AmountUsedAfter = sub.AmountUsed
					return nil
				}
				return err
			}
			sub.AmountUsed += amount
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
			returnValue.UserSubscriptionId = sub.Id
			returnValue.PreConsumed = amount
			returnValue.AmountTotal = sub.AmountTotal
			returnValue.AmountUsedBefore = usedBefore
			returnValue.AmountUsedAfter = sub.AmountUsed
			return nil
		}
		return fmt.Errorf("subscription quota insufficient, need=%d", amount)
	})
	if err != nil {
		return nil, err
	}
	return returnValue, nil
}

// RefundSubscriptionPreConsume is idempotent and refunds pre-consumed subscription quota by requestId.
func RefundSubscriptionPreConsume(requestId string) error {
	if strings.TrimSpace(requestId) == "" {
		return errors.New("requestId is empty")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var record SubscriptionPreConsumeRecord
		if err := lockForUpdate(tx).
			Where("request_id = ?", requestId).First(&record).Error; err != nil {
			return err
		}
		if record.Status == "refunded" {
			return nil
		}
		if record.PreConsumed <= 0 {
			record.Status = "refunded"
			return tx.Save(&record).Error
		}
		if err := postConsumeUserSubscriptionDeltaTx(tx, record.UserSubscriptionId, -record.PreConsumed); err != nil {
			return err
		}
		record.Status = "refunded"
		return tx.Save(&record).Error
	})
}

// ResetDueSubscriptions resets subscriptions whose next_reset_time has passed.
func ResetDueSubscriptions(limit int) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	if err := DB.Where("next_reset_time > 0 AND next_reset_time <= ? AND status = ?", now, "active").
		Order("next_reset_time asc").
		Limit(limit).
		Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	resetCount := 0
	for _, sub := range subs {
		subCopy := sub
		plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		err = DB.Transaction(func(tx *gorm.DB) error {
			var locked UserSubscription
			if err := lockForUpdate(tx).
				Where("id = ? AND next_reset_time > 0 AND next_reset_time <= ?", subCopy.Id, now).
				First(&locked).Error; err != nil {
				return nil
			}
			if err := maybeResetUserSubscriptionWithPlanTx(tx, &locked, plan, now); err != nil {
				return err
			}
			resetCount++
			return nil
		})
		if err != nil {
			return resetCount, err
		}
	}
	return resetCount, nil
}

// CleanupSubscriptionPreConsumeRecords removes old idempotency records to keep table small.
func CleanupSubscriptionPreConsumeRecords(olderThanSeconds int64) (int64, error) {
	if olderThanSeconds <= 0 {
		olderThanSeconds = 7 * 24 * 3600
	}
	cutoff := GetDBTimestamp() - olderThanSeconds
	res := DB.Where("updated_at < ?", cutoff).Delete(&SubscriptionPreConsumeRecord{})
	return res.RowsAffected, res.Error
}

type SubscriptionPlanInfo struct {
	PlanId    int
	PlanTitle string
}

func GetSubscriptionPlanInfoByUserSubscriptionId(userSubscriptionId int) (*SubscriptionPlanInfo, error) {
	if userSubscriptionId <= 0 {
		return nil, errors.New("invalid userSubscriptionId")
	}
	cacheKey := fmt.Sprintf("sub:%d", userSubscriptionId)
	if cached, found, err := getSubscriptionPlanInfoCache().Get(cacheKey); err == nil && found {
		return &cached, nil
	}
	var sub UserSubscription
	if err := DB.Select("plan_id", "plan_title_snapshot").Where("id = ?", userSubscriptionId).First(&sub).Error; err != nil {
		return nil, err
	}
	if planTitle := strings.TrimSpace(sub.PlanTitleSnapshot); planTitle != "" {
		info := &SubscriptionPlanInfo{PlanId: sub.PlanId, PlanTitle: planTitle}
		_ = getSubscriptionPlanInfoCache().SetWithTTL(cacheKey, *info, subscriptionPlanInfoCacheTTL())
		return info, nil
	}
	plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
	if err != nil {
		return nil, err
	}
	info := &SubscriptionPlanInfo{
		PlanId:    sub.PlanId,
		PlanTitle: plan.Title,
	}
	_ = getSubscriptionPlanInfoCache().SetWithTTL(cacheKey, *info, subscriptionPlanInfoCacheTTL())
	return info, nil
}

// Update subscription used amount by delta (positive consume more, negative refund).
func PostConsumeUserSubscriptionDelta(userSubscriptionId int, delta int64) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		return postConsumeUserSubscriptionDeltaTx(tx, userSubscriptionId, delta)
	})
}

func postConsumeUserSubscriptionDeltaTx(tx *gorm.DB, userSubscriptionId int, delta int64) error {
	if tx == nil {
		return errors.New("tx is nil")
	}
	if userSubscriptionId <= 0 {
		return errors.New("invalid userSubscriptionId")
	}
	if delta < -int64(common.MaxQuota) || delta > int64(common.MaxQuota) {
		return errors.New("subscription quota delta exceeds single-request limit")
	}
	if delta == 0 {
		return nil
	}
	var sub UserSubscription
	if err := lockForUpdate(tx).
		Where("id = ?", userSubscriptionId).
		First(&sub).Error; err != nil {
		return err
	}
	if sub.AmountUsed < 0 || sub.AmountTotal < 0 {
		return errors.New("subscription quota state is invalid")
	}
	var newUsed int64
	if delta > 0 {
		if sub.AmountUsed > math.MaxInt64-delta {
			return errors.New("subscription used quota overflow")
		}
		newUsed = sub.AmountUsed + delta
	} else if refund := -delta; refund < sub.AmountUsed {
		newUsed = sub.AmountUsed - refund
	}
	if sub.AmountTotal > 0 && newUsed > sub.AmountTotal {
		return fmt.Errorf("subscription used exceeds total, used=%d total=%d", newUsed, sub.AmountTotal)
	}
	sub.AmountUsed = newUsed
	return tx.Save(&sub).Error
}
