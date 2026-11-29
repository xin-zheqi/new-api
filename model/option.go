package model

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/performance_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Option struct {
	Key   string `json:"key" gorm:"primaryKey"`
	Value string `json:"value"`
}

func GetOptionValue(key string) (string, bool, error) {
	if strings.TrimSpace(key) == "" {
		return "", false, errors.New("option key is empty")
	}
	var option Option
	err := DB.Select("value").Where(map[string]interface{}{"key": key}).Take(&option).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return option.Value, true, nil
}

func GetOptionValues(keys []string) (map[string]string, error) {
	if DB == nil {
		return nil, errors.New("option database is unavailable")
	}
	if len(keys) == 0 {
		return map[string]string{}, nil
	}
	for _, key := range keys {
		if strings.TrimSpace(key) == "" {
			return nil, errors.New("option key is empty")
		}
	}
	var options []Option
	if err := DB.Select("key", "value").Where(map[string]interface{}{"key": keys}).Find(&options).Error; err != nil {
		return nil, err
	}
	values := make(map[string]string, len(options))
	for _, option := range options {
		values[option.Key] = option.Value
	}
	return values, nil
}

func AllOption() ([]*Option, error) {
	var options []*Option
	var err error
	err = DB.Find(&options).Error
	return options, err
}

func InitOptionMap() {
	common.OptionMapRWMutex.Lock()
	common.OptionMap = make(map[string]string)
	common.OptionMap[common.ContentAuditOption] = `{"enabled":false,"retention_days":7}`
	common.OptionMap[common.UpstreamRiskRecordingOption] = "false"
	common.SetUpstreamRiskRecordingEnabled(false)
	_ = common.ApplyContentAuditSettings(common.OptionMap[common.ContentAuditOption])

	// 添加原有的系统配置
	common.OptionMap["FileUploadPermission"] = strconv.Itoa(common.FileUploadPermission)
	common.OptionMap["FileDownloadPermission"] = strconv.Itoa(common.FileDownloadPermission)
	common.OptionMap["ImageUploadPermission"] = strconv.Itoa(common.ImageUploadPermission)
	common.OptionMap["ImageDownloadPermission"] = strconv.Itoa(common.ImageDownloadPermission)
	common.OptionMap["PasswordLoginEnabled"] = strconv.FormatBool(common.PasswordLoginEnabled)
	common.OptionMap["PasswordRegisterEnabled"] = strconv.FormatBool(common.PasswordRegisterEnabled)
	common.OptionMap["EmailVerificationEnabled"] = strconv.FormatBool(common.EmailVerificationEnabled)
	common.OptionMap["GitHubOAuthEnabled"] = strconv.FormatBool(common.GitHubOAuthEnabled)
	common.OptionMap["LinuxDOOAuthEnabled"] = strconv.FormatBool(common.LinuxDOOAuthEnabled)
	common.OptionMap["TelegramOAuthEnabled"] = strconv.FormatBool(common.TelegramOAuthEnabled)
	common.OptionMap["WeChatAuthEnabled"] = strconv.FormatBool(common.WeChatAuthEnabled)
	common.OptionMap["TurnstileCheckEnabled"] = strconv.FormatBool(common.TurnstileCheckEnabled)
	common.OptionMap["RegisterEnabled"] = strconv.FormatBool(common.RegisterEnabled)
	common.OptionMap["AutomaticDisableChannelEnabled"] = strconv.FormatBool(common.AutomaticDisableChannelEnabled)
	common.OptionMap["AutomaticEnableChannelEnabled"] = strconv.FormatBool(common.AutomaticEnableChannelEnabled)
	common.OptionMap["LogConsumeEnabled"] = strconv.FormatBool(common.LogConsumeEnabled)
	common.OptionMap["DisplayInCurrencyEnabled"] = strconv.FormatBool(common.DisplayInCurrencyEnabled)
	common.OptionMap["DisplayTokenStatEnabled"] = strconv.FormatBool(common.DisplayTokenStatEnabled)
	common.OptionMap["DrawingEnabled"] = strconv.FormatBool(common.DrawingEnabled)
	common.OptionMap["TaskEnabled"] = strconv.FormatBool(common.TaskEnabled)
	common.OptionMap["TaskPluginEnabled"] = strconv.FormatBool(constant.TaskPluginEnabled)
	jsplugin.DefaultRegistry.SetEnabled(constant.TaskPluginEnabled)
	common.OptionMap["TaskPluginOverrideEnabled"] = strconv.FormatBool(constant.TaskPluginOverrideEnabled)
	jsplugin.DefaultRegistry.SetOverrideEnabled(constant.TaskPluginOverrideEnabled)
	common.OptionMap[setting.TaskPluginMarketplaceSourcesKey] = setting.TaskPluginMarketplaceSources2JsonString()
	common.OptionMap[setting.TaskPluginDisabledFactoryKeysKey] = "[]"
	jsplugin.DefaultRegistry.SetDisabledFactoryKeys(nil)
	common.OptionMap["DataExportEnabled"] = strconv.FormatBool(common.DataExportEnabled)
	common.OptionMap["LotteryEnabled"] = "false"
	common.OptionMap["InvoiceApplicationDay"] = "25"
	common.OptionMap["InvoiceEnabled"] = "true"
	common.OptionMap["InvoiceLookbackDays"] = "90"
	common.OptionMap["InvoiceMonthlyLimit"] = "1"
	common.OptionMap["InvoiceSystemRechargeEnabled"] = "true"
	common.OptionMap["InvoiceRedemptionRechargeEnabled"] = "true"
	common.OptionMap["InvoiceSystemSubscriptionEnabled"] = "true"
	common.OptionMap["InvoiceRedemptionSubscriptionEnabled"] = "true"
	common.OptionMap["ChannelDisableThreshold"] = strconv.FormatFloat(common.ChannelDisableThreshold, 'f', -1, 64)
	common.OptionMap["EmailDomainRestrictionEnabled"] = strconv.FormatBool(common.EmailDomainRestrictionEnabled)
	common.OptionMap["EmailAliasRestrictionEnabled"] = strconv.FormatBool(common.EmailAliasRestrictionEnabled)
	common.OptionMap["EmailQQNumericOnlyEnabled"] = strconv.FormatBool(common.EmailQQNumericOnlyEnabled)
	common.OptionMap["EmailDomainWhitelist"] = strings.Join(common.EmailDomainWhitelist, ",")
	common.OptionMap["SMTPServer"] = ""
	common.OptionMap["SMTPFrom"] = ""
	common.OptionMap["SMTPPort"] = strconv.Itoa(common.SMTPPort)
	common.OptionMap["SMTPAccount"] = ""
	common.OptionMap["SMTPToken"] = ""
	common.OptionMap["SMTPSSLEnabled"] = strconv.FormatBool(common.SMTPSSLEnabled)
	common.OptionMap["SMTPStartTLSEnabled"] = strconv.FormatBool(common.SMTPStartTLSEnabled)
	common.OptionMap["SMTPInsecureSkipVerify"] = strconv.FormatBool(common.SMTPInsecureSkipVerify)
	common.OptionMap["SMTPForceAuthLogin"] = strconv.FormatBool(common.SMTPForceAuthLogin)
	common.OptionMap["Notice"] = ""
	common.OptionMap["About"] = ""
	common.OptionMap["HomePageContent"] = ""
	common.OptionMap["Footer"] = common.Footer
	common.OptionMap["SystemName"] = common.SystemName
	common.OptionMap["Logo"] = common.Logo
	common.OptionMap["ServerAddress"] = ""
	common.OptionMap["TaskPublicAddress"] = system_setting.TaskPublicAddress
	common.OptionMap["WorkerUrl"] = system_setting.WorkerUrl
	common.OptionMap["WorkerValidKey"] = system_setting.WorkerValidKey
	common.OptionMap["WorkerAllowHttpImageRequestEnabled"] = strconv.FormatBool(system_setting.WorkerAllowHttpImageRequestEnabled)
	common.OptionMap["PayAddress"] = ""
	common.OptionMap["CustomCallbackAddress"] = ""
	common.OptionMap["EpayId"] = ""
	common.OptionMap["EpayKey"] = ""
	common.OptionMap["Price"] = strconv.FormatFloat(operation_setting.Price, 'f', -1, 64)
	common.OptionMap["USDExchangeRate"] = strconv.FormatFloat(operation_setting.USDExchangeRate, 'f', -1, 64)
	common.OptionMap["MinTopUp"] = strconv.Itoa(operation_setting.MinTopUp)
	common.OptionMap["StripeMinTopUp"] = strconv.Itoa(setting.StripeMinTopUp)
	common.OptionMap["StripeApiSecret"] = setting.StripeApiSecret
	common.OptionMap["StripeWebhookSecret"] = setting.StripeWebhookSecret
	common.OptionMap["StripePriceId"] = setting.StripePriceId
	common.OptionMap["StripeUnitPrice"] = strconv.FormatFloat(setting.StripeUnitPrice, 'f', -1, 64)
	common.OptionMap["StripePromotionCodesEnabled"] = strconv.FormatBool(setting.StripePromotionCodesEnabled)
	common.OptionMap["CreemApiKey"] = setting.CreemApiKey
	common.OptionMap["CreemProducts"] = setting.CreemProducts
	common.OptionMap["CreemTestMode"] = strconv.FormatBool(setting.CreemTestMode)
	common.OptionMap["CreemWebhookSecret"] = setting.CreemWebhookSecret
	common.OptionMap["WaffoEnabled"] = strconv.FormatBool(setting.WaffoEnabled)
	common.OptionMap["WaffoApiKey"] = setting.WaffoApiKey
	common.OptionMap["WaffoPrivateKey"] = setting.WaffoPrivateKey
	common.OptionMap["WaffoPublicCert"] = setting.WaffoPublicCert
	common.OptionMap["WaffoSandboxPublicCert"] = setting.WaffoSandboxPublicCert
	common.OptionMap["WaffoSandboxApiKey"] = setting.WaffoSandboxApiKey
	common.OptionMap["WaffoSandboxPrivateKey"] = setting.WaffoSandboxPrivateKey
	common.OptionMap["WaffoSandbox"] = strconv.FormatBool(setting.WaffoSandbox)
	common.OptionMap["WaffoMerchantId"] = setting.WaffoMerchantId
	common.OptionMap["WaffoNotifyUrl"] = setting.WaffoNotifyUrl
	common.OptionMap["WaffoReturnUrl"] = setting.WaffoReturnUrl
	common.OptionMap["WaffoSubscriptionReturnUrl"] = setting.WaffoSubscriptionReturnUrl
	common.OptionMap["WaffoCurrency"] = setting.WaffoCurrency
	common.OptionMap["WaffoUnitPrice"] = strconv.FormatFloat(setting.WaffoUnitPrice, 'f', -1, 64)
	common.OptionMap["WaffoMinTopUp"] = strconv.Itoa(setting.WaffoMinTopUp)
	common.OptionMap["WaffoPayMethods"] = setting.WaffoPayMethods2JsonString()
	common.OptionMap["WaffoPancakeMerchantID"] = setting.WaffoPancakeMerchantID
	common.OptionMap["WaffoPancakePrivateKey"] = setting.WaffoPancakePrivateKey
	common.OptionMap["WaffoPancakeReturnURL"] = setting.WaffoPancakeReturnURL
	common.OptionMap["WaffoPancakeUnitPrice"] = strconv.FormatFloat(setting.WaffoPancakeUnitPrice, 'f', -1, 64)
	common.OptionMap["WaffoPancakeMinTopUp"] = strconv.Itoa(setting.WaffoPancakeMinTopUp)
	common.OptionMap["WaffoPancakeStoreID"] = setting.WaffoPancakeStoreID
	common.OptionMap["WaffoPancakeProductID"] = setting.WaffoPancakeProductID
	common.OptionMap["WechatEnabled"] = strconv.FormatBool(setting.WechatEnabled)
	common.OptionMap["WechatMchID"] = setting.WechatMchID
	common.OptionMap["WechatAppID"] = setting.WechatAppID
	common.OptionMap["WechatApiV3Key"] = setting.WechatApiV3Key
	common.OptionMap["WechatCertificateSerialNumber"] = setting.WechatCertificateSerialNumber
	common.OptionMap["WechatPrivateKey"] = setting.WechatPrivateKey
	common.OptionMap["WechatMerchantCertificate"] = setting.WechatMerchantCertificate
	common.OptionMap["WechatPayPublicKeyID"] = setting.WechatPayPublicKeyID
	common.OptionMap["WechatPayPublicKey"] = setting.WechatPayPublicKey
	common.OptionMap["WechatPlatformCertificate"] = setting.WechatPlatformCertificate
	common.OptionMap["WechatNotifyURL"] = setting.WechatNotifyURL
	common.OptionMap["WechatOrderExpireMinutes"] = strconv.Itoa(setting.WechatOrderExpireMinutes)
	common.OptionMap["WechatMinTopUp"] = strconv.Itoa(
		setting.EffectiveWechatMinTopUp(operation_setting.MinTopUp),
	)
	common.OptionMap["WechatUnitPrice"] = strconv.FormatFloat(
		setting.EffectiveWechatUnitPrice(operation_setting.Price), 'f', -1, 64,
	)
	common.OptionMap["TopupGroupRatio"] = common.TopupGroupRatio2JSONString()
	common.OptionMap["Chats"] = setting.Chats2JsonString()
	common.OptionMap["AutoGroups"] = setting.AutoGroups2JsonString()
	common.OptionMap["DefaultUseAutoGroup"] = strconv.FormatBool(setting.DefaultUseAutoGroup)
	common.OptionMap["MaxTokenAutoGroups"] = strconv.Itoa(setting.GetMaxTokenAutoGroups())
	common.OptionMap["PayMethods"] = operation_setting.PayMethods2JsonString()
	common.OptionMap["GitHubClientId"] = ""
	common.OptionMap["GitHubClientSecret"] = ""
	common.OptionMap["TelegramBotToken"] = ""
	common.OptionMap["TelegramBotName"] = ""
	common.OptionMap["WeChatServerAddress"] = ""
	common.OptionMap["WeChatServerToken"] = ""
	common.OptionMap["WeChatAccountQRCodeImageURL"] = ""
	common.OptionMap["TurnstileSiteKey"] = ""
	common.OptionMap["TurnstileSecretKey"] = ""
	common.OptionMap["QuotaForNewUser"] = strconv.Itoa(common.QuotaForNewUser)
	common.OptionMap[common.InvitationRewardOption] = "true"
	common.SetInvitationRewardEnabled(true)
	common.OptionMap["QuotaForInviter"] = strconv.Itoa(common.QuotaForInviter)
	common.OptionMap["QuotaForInvitee"] = strconv.Itoa(common.QuotaForInvitee)
	common.OptionMap["RegisterIPLimitEnabled"] = strconv.FormatBool(common.RegisterIPLimitEnabled)
	common.OptionMap["RegisterIPLimitDailyCount"] = strconv.Itoa(common.RegisterIPLimitDailyCount)
	common.OptionMap["RegisterIPLimitDisableInviteReward"] = strconv.FormatBool(common.RegisterIPLimitDisableInviteReward)
	common.OptionMap["RegisterIPLimitDisableInitialQuota"] = strconv.FormatBool(common.RegisterIPLimitDisableInitialQuota)
	common.OptionMap["RegisterIPLimitBlockRegistration"] = strconv.FormatBool(common.RegisterIPLimitBlockRegistration)
	common.OptionMap["QuotaRemindThreshold"] = strconv.Itoa(common.QuotaRemindThreshold)
	common.OptionMap["QuotaRemindEnabled"] = strconv.FormatBool(common.QuotaRemindEnabled)
	common.OptionMap["PreConsumedQuota"] = strconv.Itoa(common.PreConsumedQuota)
	common.OptionMap["ModelRequestRateLimitCount"] = strconv.Itoa(setting.ModelRequestRateLimitCount)
	common.OptionMap["ModelRequestRateLimitDurationMinutes"] = strconv.Itoa(setting.ModelRequestRateLimitDurationMinutes)
	common.OptionMap["ModelRequestRateLimitSuccessCount"] = strconv.Itoa(setting.ModelRequestRateLimitSuccessCount)
	common.OptionMap["ModelRequestRateLimitGroup"] = setting.ModelRequestRateLimitGroup2JSONString()
	globalAPIRateLimit := common.GetRouteRateLimitConfig(common.RouteRateLimitGlobalAPI)
	common.OptionMap[common.GlobalApiRateLimitEnabledOption] = strconv.FormatBool(globalAPIRateLimit.Enabled)
	common.OptionMap[common.GlobalApiRateLimitCountOption] = strconv.Itoa(globalAPIRateLimit.MaxRequests)
	common.OptionMap[common.GlobalApiRateLimitDurationOption] = strconv.FormatInt(globalAPIRateLimit.DurationSeconds, 10)
	globalWebRateLimit := common.GetRouteRateLimitConfig(common.RouteRateLimitGlobalWeb)
	common.OptionMap[common.GlobalWebRateLimitEnabledOption] = strconv.FormatBool(globalWebRateLimit.Enabled)
	common.OptionMap[common.GlobalWebRateLimitCountOption] = strconv.Itoa(globalWebRateLimit.MaxRequests)
	common.OptionMap[common.GlobalWebRateLimitDurationOption] = strconv.FormatInt(globalWebRateLimit.DurationSeconds, 10)
	criticalRateLimit := common.GetRouteRateLimitConfig(common.RouteRateLimitCritical)
	common.OptionMap[common.CriticalRateLimitEnabledOption] = strconv.FormatBool(criticalRateLimit.Enabled)
	common.OptionMap[common.CriticalRateLimitCountOption] = strconv.Itoa(criticalRateLimit.MaxRequests)
	common.OptionMap[common.CriticalRateLimitDurationOption] = strconv.FormatInt(criticalRateLimit.DurationSeconds, 10)
	common.OptionMap["ModelRatio"] = ratio_setting.ModelRatio2JSONString()
	common.OptionMap["ModelPrice"] = ratio_setting.ModelPrice2JSONString()
	common.OptionMap["CacheRatio"] = ratio_setting.CacheRatio2JSONString()
	common.OptionMap["CreateCacheRatio"] = ratio_setting.CreateCacheRatio2JSONString()
	common.OptionMap["GroupRatio"] = ratio_setting.GroupRatio2JSONString()
	common.OptionMap["GroupGroupRatio"] = ratio_setting.GroupGroupRatio2JSONString()
	common.OptionMap["UserUsableGroups"] = setting.UserUsableGroups2JSONString()
	common.OptionMap["CompletionRatio"] = ratio_setting.CompletionRatio2JSONString()
	common.OptionMap["ImageRatio"] = ratio_setting.ImageRatio2JSONString()
	common.OptionMap["AudioRatio"] = ratio_setting.AudioRatio2JSONString()
	common.OptionMap["AudioCompletionRatio"] = ratio_setting.AudioCompletionRatio2JSONString()
	common.OptionMap["TopUpLink"] = common.TopUpLink
	common.OptionMap["MallURL"] = common.MallURL
	//common.OptionMap["ChatLink"] = common.ChatLink
	//common.OptionMap["ChatLink2"] = common.ChatLink2
	common.OptionMap["QuotaPerUnit"] = strconv.FormatFloat(common.QuotaPerUnit, 'f', -1, 64)
	common.OptionMap["RetryTimes"] = strconv.Itoa(common.RetryTimes)
	common.OptionMap["DataExportInterval"] = strconv.Itoa(common.DataExportInterval)
	common.OptionMap["DataExportDefaultTime"] = common.DataExportDefaultTime
	common.OptionMap["DefaultCollapseSidebar"] = strconv.FormatBool(common.DefaultCollapseSidebar)
	common.OptionMap["MjNotifyEnabled"] = strconv.FormatBool(setting.MjNotifyEnabled)
	common.OptionMap["MjAccountFilterEnabled"] = strconv.FormatBool(setting.MjAccountFilterEnabled)
	common.OptionMap["MjModeClearEnabled"] = strconv.FormatBool(setting.MjModeClearEnabled)
	common.OptionMap["MjForwardUrlEnabled"] = strconv.FormatBool(setting.MjForwardUrlEnabled)
	common.OptionMap["MjActionCheckSuccessEnabled"] = strconv.FormatBool(setting.MjActionCheckSuccessEnabled)
	common.OptionMap["CheckSensitiveEnabled"] = strconv.FormatBool(setting.CheckSensitiveEnabled)
	common.OptionMap["DemoSiteEnabled"] = strconv.FormatBool(operation_setting.DemoSiteEnabled)
	common.OptionMap["SelfUseModeEnabled"] = strconv.FormatBool(operation_setting.SelfUseModeEnabled)
	common.OptionMap["ModelRequestRateLimitEnabled"] = strconv.FormatBool(setting.ModelRequestRateLimitEnabled)
	common.OptionMap["CheckSensitiveOnPromptEnabled"] = strconv.FormatBool(setting.CheckSensitiveOnPromptEnabled)
	common.OptionMap["StopOnSensitiveEnabled"] = strconv.FormatBool(setting.StopOnSensitiveEnabled)
	common.OptionMap["SensitiveWords"] = setting.SensitiveWordsToString()
	common.OptionMap["StreamCacheQueueLength"] = strconv.Itoa(setting.StreamCacheQueueLength)
	common.OptionMap["AutomaticDisableKeywords"] = operation_setting.AutomaticDisableKeywordsToString()
	common.OptionMap["AutomaticDisableStatusCodes"] = operation_setting.AutomaticDisableStatusCodesToString()
	common.OptionMap["AutomaticRetryStatusCodes"] = operation_setting.AutomaticRetryStatusCodesToString()
	common.OptionMap["ExposeRatioEnabled"] = strconv.FormatBool(ratio_setting.IsExposeRatioEnabled())

	// 自动添加所有注册的模型配置
	modelConfigs := config.GlobalConfig.ExportAllConfigs()
	for k, v := range modelConfigs {
		common.OptionMap[k] = v
	}

	common.OptionMapRWMutex.Unlock()
	loadOptionsFromDatabase()
}

func loadOptionsFromDatabase() {
	requestPolicyOptionMutex.Lock()
	defer requestPolicyOptionMutex.Unlock()
	defer func() {
		if err := refreshRequestPolicySnapshot(); err != nil {
			common.SysError("invalid request policy: " + err.Error())
		}
	}()
	options, err := AllOption()
	if err != nil {
		common.SysError("failed to load options from database: " + err.Error())
		return
	}
	common.OptionMapRWMutex.Lock()
	defer common.OptionMapRWMutex.Unlock()
	wechatUnitPriceLoaded := false
	wechatMinTopUpLoaded := false
	for _, option := range options {
		value := option.Value
		if option.Key == common.ContentAuditOption {
			// Drop the legacy database-stored secret as soon as the option is
			// loaded. Encryption keys now come exclusively from the process
			// environment and must never remain in the options table.
			normalized, normalizeErr := common.NormalizeContentAuditSettings(value)
			if normalizeErr != nil {
				common.SysLog("ignored invalid persisted option " + option.Key + ": " + normalizeErr.Error())
				continue
			}
			value = normalized
			// All nodes use the sanitized value in memory. Only the master
			// cleans storage, and never overwrites a concurrent admin update.
			if common.IsMasterNode && value != option.Value {
				if err := DB.Model(&Option{}).Where(map[string]interface{}{"key": option.Key, "value": option.Value}).Update("value", value).Error; err != nil {
					common.SysLog("failed to remove legacy content audit secret: " + err.Error())
				}
			}
		}
		if err := validateOptionValue(option.Key, value); err != nil {
			common.SysLog("ignored invalid persisted option " + option.Key + ": " + err.Error())
			continue
		}
		err := updateOptionMapLocked(option.Key, value)
		if err != nil {
			common.SysLog("failed to update option map: " + err.Error())
			continue
		}
		if option.Key == "WechatUnitPrice" {
			wechatUnitPriceLoaded = true
		}
		if option.Key == "WechatMinTopUp" {
			wechatMinTopUpLoaded = true
		}
	}
	// Older databases do not have a dedicated WeChat rate. Keep the option
	// endpoint useful by exposing the effective legacy Epay price until the
	// administrator explicitly saves a WeChat-specific value.
	if !wechatUnitPriceLoaded {
		// A periodic sync can run after an option was removed or invalidated;
		// clear the previous in-memory override before applying the fallback.
		setting.WechatUnitPrice = 0
		common.OptionMap["WechatUnitPrice"] = strconv.FormatFloat(
			setting.EffectiveWechatUnitPrice(operation_setting.Price), 'f', -1, 64,
		)
	}
	if !wechatMinTopUpLoaded {
		// Keep old installations compatible while allowing a later explicit
		// WeChat minimum to remain independent from Epay.
		setting.WechatMinTopUp = 0
		common.OptionMap["WechatMinTopUp"] = strconv.Itoa(
			setting.EffectiveWechatMinTopUp(operation_setting.MinTopUp),
		)
	}
}

func SyncOptions(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		common.SysLog("syncing options from database")
		loadOptionsFromDatabase()
	}
}

func validateOptionValue(key string, value string) error {
	if key == common.InvitationRewardOption && value != "true" && value != "false" {
		return fmt.Errorf("%s must be true or false", key)
	}
	if key == common.UpstreamRiskRecordingOption {
		if value != "true" && value != "false" {
			return fmt.Errorf("%s must be true or false", key)
		}
		return nil
	}
	if key == common.ContentAuditOption {
		return common.ValidateContentAuditSettings(value)
	}
	value = normalizeOptionValue(key, value)
	if _, recognized, err := common.NormalizeRouteRateLimitSetting(key, value); recognized {
		return err
	}
	if key == operation_setting.ToolPriceOptionKey {
		return operation_setting.ValidateToolPricesJSON(value)
	}
	if key == "payment_setting.amount_options" {
		return operation_setting.ValidatePaymentAmountOptions(value)
	}
	if key == "payment_setting.amount_discount" {
		return operation_setting.ValidatePaymentAmountDiscount(value)
	}
	if key == operation_setting.PaymentMethodSettingsOptionKey {
		return operation_setting.ValidatePaymentMethodSettings(value)
	}
	if key == operation_setting.ChannelTestConcurrencyOptionKey {
		return operation_setting.ValidateChannelTestConcurrency(value)
	}
	if key == "MaxTokenAutoGroups" {
		return setting.ValidateMaxTokenAutoGroups(value)
	}
	if key == "TopupGroupRatio" {
		return common.ValidateTopupGroupRatioByJSONString(value)
	}
	switch key {
	case "ModelRatio", "CompletionRatio", "ModelPrice", "CacheRatio", "CreateCacheRatio", "ImageRatio", "AudioRatio", "AudioCompletionRatio", "GroupRatio":
		return ratio_setting.ValidateRatioMapJSONString(value)
	case "GroupGroupRatio":
		return ratio_setting.ValidateNestedRatioMapJSONString(value)
	}
	if key == "QuotaPerUnit" || key == "USDExchangeRate" {
		parsed, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed <= 0 {
			return fmt.Errorf("%s must be a finite positive number", key)
		}
	}
	if key == "Price" || key == "StripeUnitPrice" || key == "WaffoUnitPrice" || key == "WaffoPancakeUnitPrice" {
		parsed, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed < 0 {
			return fmt.Errorf("%s must be a finite non-negative number", key)
		}
	}
	if key == "WechatUnitPrice" {
		parsed, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) ||
			parsed <= 0 || parsed > setting.MaxWechatUnitPrice {
			return fmt.Errorf("%s must be a finite positive number no greater than %d", key, setting.MaxWechatUnitPrice)
		}
	}
	if key == "WechatMinTopUp" {
		parsed, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || parsed < setting.DefaultWechatMinTopUp || parsed > setting.MaxWechatMinTopUp {
			return fmt.Errorf("WechatMinTopUp must be an integer between %d and %d", setting.DefaultWechatMinTopUp, setting.MaxWechatMinTopUp)
		}
	}
	return nil
}

func normalizeOptionValue(key string, value string) string {
	if normalized, recognized, err := common.NormalizeRouteRateLimitSetting(key, value); recognized && err == nil {
		return normalized
	}
	switch key {
	case "QuotaPerUnit", "USDExchangeRate", "Price", "StripeUnitPrice", "WaffoUnitPrice", "WaffoPancakeUnitPrice", "WechatUnitPrice", "WechatMinTopUp":
		return strings.TrimSpace(value)
	case operation_setting.PaymentMethodSettingsOptionKey:
		// An empty overlay means "no overrides". Persist a valid empty array so
		// the config manager and the in-memory option map cannot diverge.
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			return "[]"
		}
		return trimmed
	default:
		return value
	}
}

func UpdateOption(key string, value string) error {
	if IsRequestPolicyOption(key) {
		return UpdateRequestPolicyOptions(map[string]string{key: value})
	}
	if key == common.ContentAuditOption {
		normalized, err := common.NormalizeContentAuditSettings(value)
		if err != nil {
			return err
		}
		value = normalized
	}
	value = normalizeOptionValue(key, value)
	if err := validateOptionValue(key, value); err != nil {
		return err
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		option := Option{Key: key}
		if err := tx.FirstOrCreate(&option, Option{Key: key}).Error; err != nil {
			return err
		}
		option.Value = value
		return tx.Save(&option).Error
	})
	if err != nil {
		return fmt.Errorf("persist option %q: %w", key, err)
	}
	// Update OptionMap
	return updateOptionMap(key, value)
}

// UpdateOptionsBulk persists related options in one transaction and publishes
// their in-memory values while holding the option-map lock once. Readers never
// observe a partially published setting set.
func UpdateOptionsBulk(values map[string]string) error {
	if len(values) == 0 {
		return nil
	}
	normalizedValues := make(map[string]string, len(values))
	for key, value := range values {
		if key == common.ContentAuditOption {
			normalized, err := common.NormalizeContentAuditSettings(value)
			if err != nil {
				return err
			}
			value = normalized
		}
		value = normalizeOptionValue(key, value)
		if err := validateOptionValue(key, value); err != nil {
			return err
		}
		normalizedValues[key] = value
	}
	keys := make([]string, 0, len(values))
	for key := range normalizedValues {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	var policySnapshot *RequestPolicySnapshot
	for key := range normalizedValues {
		if IsRequestPolicyOption(key) {
			requestPolicyOptionMutex.Lock()
			defer requestPolicyOptionMutex.Unlock()
			options := maps.Clone(CurrentRequestPolicy().Options)
			for key, value := range normalizedValues {
				if IsRequestPolicyOption(key) {
					options[key] = value
				}
			}
			var err error
			policySnapshot, err = BuildRequestPolicy(options)
			if err != nil {
				return err
			}
			break
		}
	}

	err := DB.Transaction(func(tx *gorm.DB) error {
		options := make([]Option, 0, len(keys))
		for _, key := range keys {
			options = append(options, Option{Key: key, Value: normalizedValues[key]})
		}
		// Bound both rows (SQLite bind limits) and payload size (MySQL packet
		// limits). An unusually large individual value retains its own statement,
		// just as before; batching must not make previously valid saves too big.
		for start := 0; start < len(options); {
			end, size := start, 0
			for end < len(options) && end-start < 100 {
				rowBytes := len(options[end].Key) + len(options[end].Value)
				if end > start && rowBytes > (1<<20)-size {
					break
				}
				size += rowBytes
				end++
			}
			// GORM emits each dialect's upsert. Explicitly update value so empty
			// strings survive; all batches commit before runtime publication.
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "key"}},
				DoUpdates: clause.AssignmentColumns([]string{"value"}),
			}).Create(options[start:end]).Error; err != nil {
				return err
			}
			start = end
		}
		return nil
	})
	if err != nil {
		return err
	}
	common.OptionMapRWMutex.Lock()
	defer common.OptionMapRWMutex.Unlock()
	var firstErr error
	for _, key := range keys {
		if err := updateOptionMapLocked(key, normalizedValues[key]); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("publish option %q: %w", key, err)
		}
	}
	if firstErr == nil && policySnapshot != nil {
		requestPolicySnapshot.Store(policySnapshot)
	}
	return firstErr
}

func updateOptionMap(key string, value string) (err error) {
	common.OptionMapRWMutex.Lock()
	defer common.OptionMapRWMutex.Unlock()
	return updateOptionMapLocked(key, value)
}

func updateOptionMapLocked(key string, value string) (err error) {
	value = normalizeOptionValue(key, value)
	common.OptionMap[key] = value
	if key == common.InvitationRewardOption {
		common.SetInvitationRewardEnabled(value == "true")
		return nil
	}
	if key == common.UpstreamRiskRecordingOption {
		common.SetUpstreamRiskRecordingEnabled(value == "true")
		return nil
	}
	if key == common.ContentAuditOption {
		return common.ApplyContentAuditSettings(value)
	}
	if handled, applyErr := common.ApplyRouteRateLimitSetting(key, value); handled {
		return applyErr
	}

	// 检查是否是模型配置 - 使用更规范的方式处理
	if handleConfigUpdate(key, value) {
		return nil // 已由配置系统处理
	}

	// 处理传统配置项...
	if strings.HasSuffix(key, "Permission") {
		intValue, _ := strconv.Atoi(value)
		switch key {
		case "FileUploadPermission":
			common.FileUploadPermission = intValue
		case "FileDownloadPermission":
			common.FileDownloadPermission = intValue
		case "ImageUploadPermission":
			common.ImageUploadPermission = intValue
		case "ImageDownloadPermission":
			common.ImageDownloadPermission = intValue
		}
	}
	if strings.HasSuffix(key, "Enabled") || key == "DefaultCollapseSidebar" || key == "DefaultUseAutoGroup" || key == "SMTPForceAuthLogin" ||
		key == "SMTPInsecureSkipVerify" || key == "RegisterIPLimitDisableInviteReward" || key == "RegisterIPLimitDisableInitialQuota" || key == "RegisterIPLimitBlockRegistration" {
		boolValue := value == "true"
		switch key {
		case "PasswordRegisterEnabled":
			common.PasswordRegisterEnabled = boolValue
		case "PasswordLoginEnabled":
			common.PasswordLoginEnabled = boolValue
		case "EmailVerificationEnabled":
			common.EmailVerificationEnabled = boolValue
		case "GitHubOAuthEnabled":
			common.GitHubOAuthEnabled = boolValue
		case "LinuxDOOAuthEnabled":
			common.LinuxDOOAuthEnabled = boolValue
		case "WeChatAuthEnabled":
			common.WeChatAuthEnabled = boolValue
		case "TelegramOAuthEnabled":
			common.TelegramOAuthEnabled = boolValue
		case "TurnstileCheckEnabled":
			common.TurnstileCheckEnabled = boolValue
		case "RegisterEnabled":
			common.RegisterEnabled = boolValue
		case "RegisterIPLimitEnabled":
			common.RegisterIPLimitEnabled = boolValue
		case "RegisterIPLimitDisableInviteReward":
			common.RegisterIPLimitDisableInviteReward = boolValue
		case "RegisterIPLimitDisableInitialQuota":
			common.RegisterIPLimitDisableInitialQuota = boolValue
		case "RegisterIPLimitBlockRegistration":
			common.RegisterIPLimitBlockRegistration = boolValue
		case "EmailDomainRestrictionEnabled":
			common.EmailDomainRestrictionEnabled = boolValue
		case "EmailAliasRestrictionEnabled":
			common.EmailAliasRestrictionEnabled = boolValue
		case "EmailQQNumericOnlyEnabled":
			common.EmailQQNumericOnlyEnabled = boolValue
		case "AutomaticDisableChannelEnabled":
			common.AutomaticDisableChannelEnabled = boolValue
		case "AutomaticEnableChannelEnabled":
			common.AutomaticEnableChannelEnabled = boolValue
		case "QuotaRemindEnabled":
			common.QuotaRemindEnabled = boolValue
		case "LogConsumeEnabled":
			common.LogConsumeEnabled = boolValue
		case "DisplayInCurrencyEnabled":
			// 兼容旧字段：同步到新配置 general_setting.quota_display_type（运行时生效）
			// true -> USD, false -> TOKENS
			newVal := "USD"
			if !boolValue {
				newVal = "TOKENS"
			}
			if cfg := config.GlobalConfig.Get("general_setting"); cfg != nil {
				_ = config.UpdateConfigFromMap(cfg, map[string]string{"quota_display_type": newVal})
			}
		case "DisplayTokenStatEnabled":
			common.DisplayTokenStatEnabled = boolValue
		case "DrawingEnabled":
			common.DrawingEnabled = boolValue
		case "TaskEnabled":
			common.TaskEnabled = boolValue
		case "TaskPluginEnabled":
			constant.TaskPluginEnabled = boolValue
			jsplugin.DefaultRegistry.SetEnabled(boolValue)
		case "TaskPluginOverrideEnabled":
			constant.TaskPluginOverrideEnabled = boolValue
			jsplugin.DefaultRegistry.SetOverrideEnabled(boolValue)
		case "DataExportEnabled":
			common.DataExportEnabled = boolValue
		case "DefaultCollapseSidebar":
			common.DefaultCollapseSidebar = boolValue
		case "MjNotifyEnabled":
			setting.MjNotifyEnabled = boolValue
		case "MjAccountFilterEnabled":
			setting.MjAccountFilterEnabled = boolValue
		case "MjModeClearEnabled":
			setting.MjModeClearEnabled = boolValue
		case "MjForwardUrlEnabled":
			setting.MjForwardUrlEnabled = boolValue
		case "MjActionCheckSuccessEnabled":
			setting.MjActionCheckSuccessEnabled = boolValue
		case "CheckSensitiveEnabled":
			setting.CheckSensitiveEnabled = boolValue
		case "DemoSiteEnabled":
			operation_setting.DemoSiteEnabled = boolValue
		case "SelfUseModeEnabled":
			operation_setting.SelfUseModeEnabled = boolValue
		case "CheckSensitiveOnPromptEnabled":
			setting.CheckSensitiveOnPromptEnabled = boolValue
		case "ModelRequestRateLimitEnabled":
			setting.ModelRequestRateLimitEnabled = boolValue
		case "StopOnSensitiveEnabled":
			setting.StopOnSensitiveEnabled = boolValue
		case "SMTPSSLEnabled":
			common.SMTPSSLEnabled = boolValue
		case "SMTPStartTLSEnabled":
			common.SMTPStartTLSEnabled = boolValue
		case "SMTPInsecureSkipVerify":
			common.SMTPInsecureSkipVerify = boolValue
		case "SMTPForceAuthLogin":
			common.SMTPForceAuthLogin = boolValue
		case "WorkerAllowHttpImageRequestEnabled":
			system_setting.WorkerAllowHttpImageRequestEnabled = boolValue
		case "DefaultUseAutoGroup":
			setting.DefaultUseAutoGroup = boolValue
		case "ExposeRatioEnabled":
			ratio_setting.SetExposeRatioEnabled(boolValue)
		}
	}
	if key == setting.TaskPluginDisabledFactoryKeysKey {
		jsplugin.DefaultRegistry.SetDisabledFactoryKeys(setting.ParseTaskPluginDisabledFactoryKeys(value))
	}
	switch key {
	case "EmailDomainWhitelist":
		common.EmailDomainWhitelist = strings.Split(value, ",")
	case "SMTPServer":
		common.SMTPServer = value
	case "SMTPPort":
		intValue, _ := strconv.Atoi(value)
		common.SMTPPort = intValue
	case "SMTPAccount":
		common.SMTPAccount = value
	case "SMTPFrom":
		common.SMTPFrom = value
	case "SMTPToken":
		common.SMTPToken = value
	case "ServerAddress":
		system_setting.ServerAddress = value
	case "TaskPublicAddress":
		system_setting.TaskPublicAddress = value
	case "WorkerUrl":
		system_setting.WorkerUrl = value
	case "WorkerValidKey":
		system_setting.WorkerValidKey = value
	case "PayAddress":
		operation_setting.PayAddress = value
	case "Chats":
		err = setting.UpdateChatsByJsonString(value)
	case "AutoGroups":
		err = setting.UpdateAutoGroupsByJsonString(value)
	case "MaxTokenAutoGroups":
		err = setting.UpdateMaxTokenAutoGroups(value)
	case "CustomCallbackAddress":
		operation_setting.CustomCallbackAddress = value
	case "EpayId":
		operation_setting.EpayId = value
	case "EpayKey":
		operation_setting.EpayKey = value
	case "Price":
		operation_setting.Price, _ = strconv.ParseFloat(value, 64)
		if setting.WechatUnitPrice == 0 {
			common.OptionMap["WechatUnitPrice"] = strconv.FormatFloat(
				setting.EffectiveWechatUnitPrice(operation_setting.Price), 'f', -1, 64,
			)
		}
	case "USDExchangeRate":
		operation_setting.USDExchangeRate, _ = strconv.ParseFloat(value, 64)
	case "MinTopUp":
		operation_setting.MinTopUp, _ = strconv.Atoi(value)
		if setting.WechatMinTopUp == 0 {
			common.OptionMap["WechatMinTopUp"] = strconv.Itoa(
				setting.EffectiveWechatMinTopUp(operation_setting.MinTopUp),
			)
		}
	case "StripeApiSecret":
		setting.StripeApiSecret = value
	case "StripeWebhookSecret":
		setting.StripeWebhookSecret = value
	case "StripePriceId":
		setting.StripePriceId = value
	case "StripeUnitPrice":
		setting.StripeUnitPrice, _ = strconv.ParseFloat(value, 64)
	case "StripeMinTopUp":
		setting.StripeMinTopUp, _ = strconv.Atoi(value)
	case "StripePromotionCodesEnabled":
		setting.StripePromotionCodesEnabled = value == "true"
	case "CreemApiKey":
		setting.CreemApiKey = value
	case "CreemProducts":
		setting.CreemProducts = value
	case "CreemTestMode":
		setting.CreemTestMode = value == "true"
	case "CreemWebhookSecret":
		setting.CreemWebhookSecret = value
	case "WaffoEnabled":
		setting.WaffoEnabled = value == "true"
	case "WaffoApiKey":
		setting.WaffoApiKey = value
	case "WaffoPrivateKey":
		setting.WaffoPrivateKey = value
	case "WaffoPublicCert":
		setting.WaffoPublicCert = value
	case "WaffoSandboxPublicCert":
		setting.WaffoSandboxPublicCert = value
	case "WaffoSandboxApiKey":
		setting.WaffoSandboxApiKey = value
	case "WaffoSandboxPrivateKey":
		setting.WaffoSandboxPrivateKey = value
	case "WaffoSandbox":
		setting.WaffoSandbox = value == "true"
	case "WaffoMerchantId":
		setting.WaffoMerchantId = value
	case "WaffoNotifyUrl":
		setting.WaffoNotifyUrl = value
	case "WaffoReturnUrl":
		setting.WaffoReturnUrl = value
	case "WaffoSubscriptionReturnUrl":
		setting.WaffoSubscriptionReturnUrl = value
	case "WaffoCurrency":
		setting.WaffoCurrency = value
	case "WaffoUnitPrice":
		setting.WaffoUnitPrice, _ = strconv.ParseFloat(value, 64)
	case "WaffoMinTopUp":
		setting.WaffoMinTopUp, _ = strconv.Atoi(value)
	case "WaffoPancakeMerchantID":
		setting.WaffoPancakeMerchantID = value
	case "WaffoPancakePrivateKey":
		setting.WaffoPancakePrivateKey = value
	case "WaffoPancakeReturnURL":
		setting.WaffoPancakeReturnURL = value
	case "WaffoPancakeStoreID":
		setting.WaffoPancakeStoreID = value
	case "WaffoPancakeProductID":
		setting.WaffoPancakeProductID = value
	case "WaffoPancakeUnitPrice":
		setting.WaffoPancakeUnitPrice, _ = strconv.ParseFloat(value, 64)
	case "WaffoPancakeMinTopUp":
		setting.WaffoPancakeMinTopUp, _ = strconv.Atoi(value)
	case "WechatEnabled":
		setting.WechatEnabled = value == "true"
	case "WechatMchID":
		setting.WechatMchID = value
	case "WechatAppID":
		setting.WechatAppID = value
	case "WechatApiV3Key":
		setting.WechatApiV3Key = value
	case "WechatCertificateSerialNumber":
		setting.WechatCertificateSerialNumber = value
	case "WechatPrivateKey":
		setting.WechatPrivateKey = value
	case "WechatMerchantCertificate":
		setting.WechatMerchantCertificate = value
	case "WechatPayPublicKeyID":
		setting.WechatPayPublicKeyID = value
	case "WechatPayPublicKey":
		setting.WechatPayPublicKey = value
	case "WechatPlatformCertificate":
		setting.WechatPlatformCertificate = value
	case "WechatNotifyURL":
		setting.WechatNotifyURL = value
	case "WechatOrderExpireMinutes":
		setting.WechatOrderExpireMinutes, _ = strconv.Atoi(value)
	case "WechatUnitPrice":
		setting.WechatUnitPrice, _ = strconv.ParseFloat(value, 64)
	case "WechatMinTopUp":
		setting.WechatMinTopUp, _ = strconv.Atoi(value)
	case "TopupGroupRatio":
		err = common.UpdateTopupGroupRatioByJSONString(value)
	case "GitHubClientId":
		common.GitHubClientId = value
	case "GitHubClientSecret":
		common.GitHubClientSecret = value
	case "LinuxDOClientId":
		common.LinuxDOClientId = value
	case "LinuxDOClientSecret":
		common.LinuxDOClientSecret = value
	case "LinuxDOMinimumTrustLevel":
		common.LinuxDOMinimumTrustLevel, _ = strconv.Atoi(value)
	case "Footer":
		common.Footer = value
	case "SystemName":
		common.SystemName = value
	case "Logo":
		common.Logo = value
	case "WeChatServerAddress":
		common.WeChatServerAddress = value
	case "WeChatServerToken":
		common.WeChatServerToken = value
	case "WeChatAccountQRCodeImageURL":
		common.WeChatAccountQRCodeImageURL = value
	case "TelegramBotToken":
		common.TelegramBotToken = value
	case "TelegramBotName":
		common.TelegramBotName = value
	case "TurnstileSiteKey":
		common.TurnstileSiteKey = value
	case "TurnstileSecretKey":
		common.TurnstileSecretKey = value
	case "QuotaForNewUser":
		common.QuotaForNewUser, _ = strconv.Atoi(value)
	case "QuotaForInviter":
		common.QuotaForInviter, _ = strconv.Atoi(value)
	case "QuotaForInvitee":
		common.QuotaForInvitee, _ = strconv.Atoi(value)
	case "RegisterIPLimitDailyCount":
		common.RegisterIPLimitDailyCount, _ = strconv.Atoi(value)
		if common.RegisterIPLimitDailyCount < 1 {
			common.RegisterIPLimitDailyCount = 1
		}
	case "QuotaRemindThreshold":
		common.QuotaRemindThreshold, _ = strconv.Atoi(value)
	case "PreConsumedQuota":
		common.PreConsumedQuota, _ = strconv.Atoi(value)
	case "ModelRequestRateLimitCount":
		setting.ModelRequestRateLimitCount, _ = strconv.Atoi(value)
	case "ModelRequestRateLimitDurationMinutes":
		setting.ModelRequestRateLimitDurationMinutes, _ = strconv.Atoi(value)
	case "ModelRequestRateLimitSuccessCount":
		setting.ModelRequestRateLimitSuccessCount, _ = strconv.Atoi(value)
	case "ModelRequestRateLimitGroup":
		err = setting.UpdateModelRequestRateLimitGroupByJSONString(value)
	case "RetryTimes":
		common.RetryTimes, _ = strconv.Atoi(value)
	case "DataExportInterval":
		common.DataExportInterval, _ = strconv.Atoi(value)
	case "DataExportDefaultTime":
		common.DataExportDefaultTime = value
	case "ModelRatio":
		err = ratio_setting.UpdateModelRatioByJSONString(value)
	case "GroupRatio":
		err = ratio_setting.UpdateGroupRatioByJSONString(value)
	case "GroupGroupRatio":
		err = ratio_setting.UpdateGroupGroupRatioByJSONString(value)
	case "UserUsableGroups":
		err = setting.UpdateUserUsableGroupsByJSONString(value)
	case "CompletionRatio":
		err = ratio_setting.UpdateCompletionRatioByJSONString(value)
	case "ModelPrice":
		err = ratio_setting.UpdateModelPriceByJSONString(value)
	case "CacheRatio":
		err = ratio_setting.UpdateCacheRatioByJSONString(value)
	case "CreateCacheRatio":
		err = ratio_setting.UpdateCreateCacheRatioByJSONString(value)
	case "ImageRatio":
		err = ratio_setting.UpdateImageRatioByJSONString(value)
	case "AudioRatio":
		err = ratio_setting.UpdateAudioRatioByJSONString(value)
	case "AudioCompletionRatio":
		err = ratio_setting.UpdateAudioCompletionRatioByJSONString(value)
	case "TopUpLink":
		common.TopUpLink = value
	case "MallURL":
		common.MallURL = value
	//case "ChatLink":
	//	common.ChatLink = value
	//case "ChatLink2":
	//	common.ChatLink2 = value
	case "ChannelDisableThreshold":
		common.ChannelDisableThreshold, _ = strconv.ParseFloat(value, 64)
	case "QuotaPerUnit":
		common.QuotaPerUnit, _ = strconv.ParseFloat(value, 64)
	case "SensitiveWords":
		setting.SensitiveWordsFromString(value)
	case "AutomaticDisableKeywords":
		operation_setting.AutomaticDisableKeywordsFromString(value)
	case "AutomaticDisableStatusCodes":
		err = operation_setting.AutomaticDisableStatusCodesFromString(value)
	case "AutomaticRetryStatusCodes":
		err = operation_setting.AutomaticRetryStatusCodesFromString(value)
	case "StreamCacheQueueLength":
		setting.StreamCacheQueueLength, _ = strconv.Atoi(value)
	case "PayMethods":
		err = operation_setting.UpdatePayMethodsByJsonString(value)
	case "WaffoPayMethods":
		// WaffoPayMethods is read directly from OptionMap via setting.GetWaffoPayMethods().
		// The value is already stored in OptionMap at the top of this function (line: common.OptionMap[key] = value).
		// No additional in-memory variable to update.
	}
	return err
}

// handleConfigUpdate 处理分层配置更新，返回是否已处理
func handleConfigUpdate(key, value string) bool {
	if key == operation_setting.ToolPriceOptionKey {
		operation_setting.LoadToolPricesFromJSONString(value)
		return true
	}

	parts := strings.SplitN(key, ".", 2)
	if len(parts) != 2 {
		return false // 不是分层配置
	}

	configName := parts[0]
	configKey := parts[1]

	// 获取配置对象
	cfg := config.GlobalConfig.Get(configName)
	if cfg == nil {
		return false // 未注册的配置
	}

	// 更新配置
	configMap := map[string]string{
		configKey: value,
	}
	config.UpdateConfigFromMap(cfg, configMap)

	// 特定配置的后处理
	if configName == "performance_setting" {
		performance_setting.UpdateAndSync()
	} else if configName == "billing_setting" {
		InvalidatePricingCache()
		ratio_setting.InvalidateExposedDataCache()
	} else if configName == "theme" {
		system_setting.UpdateAndSyncTheme()
	} else if configName == "token_setting" {
		operation_setting.NormalizeTokenSetting()
	}

	return true // 已处理
}
