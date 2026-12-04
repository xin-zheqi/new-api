package model

import (
	"errors"
	"fmt"
	"log"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"

	"github.com/glebarez/sqlite"
	mysqldriver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/clickhouse"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// SQLite is the process default. InitDB calls initCol again after selecting a
// configured dialect, so PostgreSQL receives its required quoting before use.
var commonGroupCol = "`group`"
var commonKeyCol = "`key`"
var commonTrueVal = "1"
var commonFalseVal = "0"

var logKeyCol = "`key`"
var logGroupCol = "`group`"

// jsonScanBytes 归一化 json 列的驱动返回值:不同驱动/协议模式下同一列可能
// 以 []byte 或 string 返回,静默丢弃 string 会导致字段被清零而不报错。
func jsonScanBytes(value interface{}) []byte {
	switch v := value.(type) {
	case []byte:
		return v
	case string:
		return []byte(v)
	default:
		return nil
	}
}

func initCol() {
	// init common column names
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		commonGroupCol = `"group"`
		commonKeyCol = `"key"`
		commonTrueVal = "true"
		commonFalseVal = "false"
	} else {
		commonGroupCol = "`group`"
		commonKeyCol = "`key`"
		commonTrueVal = "1"
		commonFalseVal = "0"
	}
	switch common.LogDatabaseType() {
	case common.DatabaseTypePostgreSQL:
		logGroupCol = `"group"`
		logKeyCol = `"key"`
	default:
		logGroupCol = "`group`"
		logKeyCol = "`key`"
	}
}

var DB *gorm.DB

var LOG_DB *gorm.DB

func createRootAccountIfNeed() error {
	var user User
	//if user.Status != common.UserStatusEnabled {
	if err := DB.First(&user).Error; err != nil {
		common.SysLog("no user exists, create a root user for you: username is root, password is 123456")
		hashedPassword, err := common.Password2Hash("123456")
		if err != nil {
			return err
		}
		rootUser := User{
			Username:    "root",
			Password:    hashedPassword,
			Role:        common.RoleRootUser,
			Status:      common.UserStatusEnabled,
			DisplayName: "Root User",
			AccessToken: nil,
			Quota:       100000000,
		}
		DB.Create(&rootUser)
	}
	return nil
}

func CheckSetup() {
	setup := GetSetup()
	if setup == nil {
		// No setup record exists, check if we have a root user
		if RootUserExists() {
			common.SysLog("system is not initialized, but root user exists")
			// Every node recognizes an existing installation; only the master
			// backfills its legacy setup record in the shared database.
			if common.IsMasterNode {
				newSetup := Setup{
					Version:       common.Version,
					InitializedAt: time.Now().Unix(),
				}
				err := DB.Create(&newSetup).Error
				if err != nil {
					common.SysLog("failed to create setup record: " + err.Error())
				}
			}
			constant.Setup = true
		} else {
			common.SysLog("system is not initialized and no root user exists")
			constant.Setup = false
		}
	} else {
		// Setup record exists, system is initialized
		common.SysLog("system is already initialized at: " + time.Unix(setup.InitializedAt, 0).String())
		constant.Setup = true
	}
}

func isClickHouseDSN(dsn string) bool {
	return strings.HasPrefix(dsn, "clickhouse://") ||
		strings.HasPrefix(dsn, "tcp://") ||
		strings.HasPrefix(dsn, "http://") ||
		strings.HasPrefix(dsn, "https://")
}

func normalizeClickHouseDSN(dsn string) string {
	parsed, err := url.Parse(dsn)
	if err != nil || parsed.Scheme != "https" {
		return dsn
	}
	query := parsed.Query()
	if _, ok := query["secure"]; !ok {
		query.Set("secure", "true")
		parsed.RawQuery = query.Encode()
	}
	return parsed.String()
}

func isLocalDatabaseHost(host string) bool {
	host = strings.ToLower(strings.Trim(strings.TrimSpace(host), "[]"))
	if host == "" || host == "localhost" || !strings.Contains(host, ".") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback() || ip.IsPrivate()
	}
	return strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal") ||
		strings.HasSuffix(host, ".svc") ||
		strings.HasSuffix(host, ".cluster.local")
}

func validateRemoteDatabaseTLS(dsn string, postgresDSN bool, allowInsecure bool) error {
	if postgresDSN {
		parsed, err := url.Parse(dsn)
		if err != nil {
			return fmt.Errorf("invalid PostgreSQL DSN")
		}
		if isLocalDatabaseHost(parsed.Hostname()) || allowInsecure {
			return nil
		}
		switch strings.ToLower(parsed.Query().Get("sslmode")) {
		case "require", "verify-ca", "verify-full":
			return nil
		default:
			return fmt.Errorf("remote PostgreSQL requires sslmode=require or stronger; set ALLOW_INSECURE_REMOTE_DATABASE=true only for a trusted private network")
		}
	}

	config, err := mysqldriver.ParseDSN(dsn)
	if err != nil {
		return fmt.Errorf("invalid MySQL DSN")
	}
	if config.Net != "tcp" || allowInsecure {
		return nil
	}
	host := config.Addr
	if parsedHost, _, splitErr := net.SplitHostPort(config.Addr); splitErr == nil {
		host = parsedHost
	}
	if isLocalDatabaseHost(host) {
		return nil
	}
	tlsMode := strings.ToLower(config.TLSConfig)
	if tlsMode != "" && tlsMode != "false" && tlsMode != "preferred" {
		return nil
	}
	return fmt.Errorf("remote MySQL requires tls=true or a registered TLS config; set ALLOW_INSECURE_REMOTE_DATABASE=true only for a trusted private network")
}

func chooseDB(envName string, isLog bool) (*gorm.DB, common.DatabaseType, error) {
	dsn := os.Getenv(envName)
	if dsn != "" {
		if isClickHouseDSN(dsn) {
			if !isLog {
				return nil, "", fmt.Errorf("%s does not support ClickHouse; use SQLite, MySQL, or PostgreSQL for the primary database and LOG_SQL_DSN for ClickHouse logs", envName)
			}
			common.SysLog("using ClickHouse as log database")
			db, err := gorm.Open(clickhouse.Open(normalizeClickHouseDSN(dsn)), newGormConfig(false, os.Stdout))
			return db, common.DatabaseTypeClickHouse, err
		}
		if strings.HasPrefix(dsn, "postgres://") || strings.HasPrefix(dsn, "postgresql://") {
			if err := validateRemoteDatabaseTLS(dsn, true, common.GetEnvOrDefaultBool("ALLOW_INSECURE_REMOTE_DATABASE", false)); err != nil {
				return nil, "", fmt.Errorf("%s: %w", envName, err)
			}
			// Use PostgreSQL
			common.SysLog("using PostgreSQL as database")
			// 同时关闭 pgx 隐式与 GORM 显式预处理语句:命名 prepared statement 与
			// 事务池代理(PgBouncer/Neon/Supabase)不兼容,会触发 FATAL 08P01/42P05。
			db, err := gorm.Open(postgres.New(postgres.Config{
				DSN:                  dsn,
				PreferSimpleProtocol: true, // disables implicit prepared statement usage
			}), newGormConfig(true, os.Stdout))
			return db, common.DatabaseTypePostgreSQL, err
		}
		if strings.HasPrefix(dsn, "local") {
			common.SysLog("SQL_DSN not set, using SQLite as database")
			db, err := gorm.Open(sqlite.Open(common.SQLitePath), newGormConfig(true, os.Stdout))
			return db, common.DatabaseTypeSQLite, err
		}
		// Use MySQL
		common.SysLog("using MySQL as database")
		// check parseTime
		if !strings.Contains(dsn, "parseTime") {
			if strings.Contains(dsn, "?") {
				dsn += "&parseTime=true"
			} else {
				dsn += "?parseTime=true"
			}
		}
		if err := validateRemoteDatabaseTLS(dsn, false, common.GetEnvOrDefaultBool("ALLOW_INSECURE_REMOTE_DATABASE", false)); err != nil {
			return nil, "", fmt.Errorf("%s: %w", envName, err)
		}
		db, err := gorm.Open(mysql.Open(dsn), newGormConfig(true, os.Stdout))
		return db, common.DatabaseTypeMySQL, err
	}
	// Use SQLite
	common.SysLog("SQL_DSN not set, using SQLite as database")
	db, err := gorm.Open(sqlite.Open(common.SQLitePath), newGormConfig(true, os.Stdout))
	return db, common.DatabaseTypeSQLite, err
}

func InitDB() (err error) {
	db, dbType, err := chooseDB("SQL_DSN", false)
	if err == nil {
		common.SetMainDatabaseType(dbType)
		if os.Getenv("LOG_SQL_DSN") == "" {
			common.SetLogDatabaseType(dbType)
		}
		initCol()
		if common.DebugEnabled {
			db = db.Debug()
		}
		DB = db
		// MySQL charset/collation startup check: ensure Chinese-capable charset
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			if err := checkMySQLChineseSupport(DB); err != nil {
				panic(err)
			}
		}
		sqlDB, err := DB.DB()
		if err != nil {
			return err
		}
		sqlDB.SetMaxIdleConns(common.GetEnvOrDefault("SQL_MAX_IDLE_CONNS", 100))
		sqlDB.SetMaxOpenConns(common.GetEnvOrDefault("SQL_MAX_OPEN_CONNS", 1000))
		sqlDB.SetConnMaxLifetime(time.Second * time.Duration(common.GetEnvOrDefault("SQL_MAX_LIFETIME", 60)))

		if !common.IsMasterNode {
			return nil
		}
		if err := ensureUserQuotaColumns(DB, common.MainDatabaseType()); err != nil {
			return err
		}
		if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
			//_, _ = sqlDB.Exec("ALTER TABLE channels MODIFY model_mapping TEXT;") // TODO: delete this line when most users have upgraded
		}
		common.SysLog("database migration started")
		err = migrateDB()
		return err
	} else {
		common.FatalLog(err)
	}
	return err
}

func InitLogDB() (err error) {
	if os.Getenv("LOG_SQL_DSN") == "" {
		LOG_DB = DB
		common.SetLogDatabaseType(common.MainDatabaseType())
		initCol()
		return
	}
	db, dbType, err := chooseDB("LOG_SQL_DSN", true)
	if err == nil {
		common.SetLogDatabaseType(dbType)
		initCol()
		if common.DebugEnabled {
			db = db.Debug()
		}
		LOG_DB = db
		// If log DB is MySQL, also ensure Chinese-capable charset
		if common.UsingLogDatabase(common.DatabaseTypeMySQL) {
			if err := checkMySQLChineseSupport(LOG_DB); err != nil {
				panic(err)
			}
		}
		sqlDB, err := LOG_DB.DB()
		if err != nil {
			return err
		}
		sqlDB.SetMaxIdleConns(common.GetEnvOrDefault("SQL_MAX_IDLE_CONNS", 100))
		sqlDB.SetMaxOpenConns(common.GetEnvOrDefault("SQL_MAX_OPEN_CONNS", 1000))
		sqlDB.SetConnMaxLifetime(time.Second * time.Duration(common.GetEnvOrDefault("SQL_MAX_LIFETIME", 60)))

		if !common.IsMasterNode {
			return nil
		}
		common.SysLog("database migration started")
		err = migrateLOGDB()
		return err
	} else {
		common.FatalLog(err)
	}
	return err
}

var userQuotaColumns = []struct {
	column string
	field  string
}{
	{column: "quota", field: "Quota"},
	{column: "used_quota", field: "UsedQuota"},
	{column: "aff_quota", field: "AffQuota"},
	{column: "aff_history", field: "AffHistoryQuota"},
}

// ensureUserQuotaColumns upgrades legacy wallet columns before AutoMigrate so
// existing balances remain usable by the 64-bit quota domain.
func ensureUserQuotaColumns(db *gorm.DB, dbType common.DatabaseType) error {
	if db == nil || dbType == common.DatabaseTypeSQLite {
		return nil
	}
	if !db.Migrator().HasTable(&User{}) {
		return nil
	}
	columnTypes, err := db.Migrator().ColumnTypes(&User{})
	if err != nil {
		return fmt.Errorf("failed to inspect users schema: %w", err)
	}
	columnTypeByName := make(map[string]string, len(columnTypes))
	for _, columnType := range columnTypes {
		columnTypeByName[strings.ToLower(columnType.Name())] = columnType.DatabaseTypeName()
	}
	for _, quotaColumn := range userQuotaColumns {
		dataType, exists := columnTypeByName[quotaColumn.column]
		if !exists || is64BitIntegerType(dbType, dataType) {
			continue
		}
		common.SysLog(fmt.Sprintf("upgrading users.%s from %s to 64-bit integer", quotaColumn.column, dataType))
		if err := db.Migrator().AlterColumn(&User{}, quotaColumn.field); err != nil {
			return fmt.Errorf("upgrade users.%s to 64-bit integer: %w", quotaColumn.column, err)
		}
	}

	columnTypes, err = db.Migrator().ColumnTypes(&User{})
	if err != nil {
		return fmt.Errorf("verify users schema after quota migration: %w", err)
	}
	for _, actual := range columnTypes {
		for _, quotaColumn := range userQuotaColumns {
			if strings.EqualFold(actual.Name(), quotaColumn.column) && !is64BitIntegerType(dbType, actual.DatabaseTypeName()) {
				return fmt.Errorf("users.%s still uses %s after quota migration", quotaColumn.column, actual.DatabaseTypeName())
			}
		}
	}
	return nil
}

func is64BitIntegerType(dbType common.DatabaseType, dataType string) bool {
	normalized := strings.ToLower(strings.TrimSpace(dataType))
	switch dbType {
	case common.DatabaseTypeMySQL:
		return normalized == "bigint" || normalized == "unsigned bigint" || normalized == "bigint unsigned"
	case common.DatabaseTypePostgreSQL:
		return normalized == "bigint" || normalized == "int8"
	default:
		return false
	}
}

func migrateDB() error {
	if err := migrateTokenKeyUniqueness(DB); err != nil {
		return err
	}
	if err := migratePrefillGroupUniqueness(DB); err != nil {
		return err
	}
	// Migrate price_amount column from float/double to decimal for existing tables
	migrateSubscriptionPlanPriceAmount()
	// Migrate model_limits column from varchar to text for existing tables
	if err := migrateTokenModelLimitsToText(); err != nil {
		return err
	}

	autoMigrateModels := []interface{}{
		&Channel{},
		&Token{},
		&User{},
		&UserSession{},
		&AuthFlow{},
		&ContentAuditPolicy{},
		&UpstreamRiskRecord{},
		&UpstreamRiskPayload{},
		&ContentAuditRecord{},
		&ContentAuditSequence{},
		&StoredBlob{},
		&ExternalIdentityClaim{},
		&PasskeyCredential{},
		&Option{},
		&LoginEncryptionKey{},
		&Redemption{},
		&Ability{},
		&Log{},
		&Midjourney{},
		&TopUp{},
		&QuotaData{},
		&Task{},
		&TaskPlugin{},
		&Model{},
		&Vendor{},
		&PrefillGroup{},
		&Setup{},
		&TwoFA{},
		&TwoFABackupCode{},
		&Checkin{},
		&SubscriptionOrder{},
		&UserSubscription{},
		&InvoiceApplication{},
		&InvoiceApplicationItem{},
		&Ticket{},
		&TicketMessage{},
		&TicketAttachment{},
		&SubscriptionPreConsumeRecord{},
		&CustomOAuthProvider{},
		&UserOAuthBinding{},
		&PerfMetric{},
		&SystemInstance{},
		&SystemTask{},
		&SystemTaskLock{},
		&CasbinRule{},
		&AuthzRole{},
		&LotteryRound{},
		&LotteryPrize{},
		&LotteryEntry{},
	}
	if !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		autoMigrateModels = append(autoMigrateModels, &Lottery{})
	}
	err := DB.AutoMigrate(autoMigrateModels...)
	if err != nil {
		return err
	}
	if err := migrateLegacyPersistentBlobs(); err != nil {
		return err
	}
	if err := dropLegacyPersistentFileColumns(); err != nil {
		return err
	}
	if err := InitializeUserAuthVersions(); err != nil {
		return err
	}
	if err := InitializeExternalIdentityClaims(); err != nil {
		return err
	}
	if err := normalizeTicketActiveSlotIndex(); err != nil {
		return err
	}
	if err := dropInvoiceApplicationUserConstraint(); err != nil {
		return err
	}
	if err := normalizeInvoiceApplicationIndex(); err != nil {
		return err
	}
	if err := normalizeInvoiceApplicationItemIndex(); err != nil {
		return err
	}
	if err := migrateInvoicePaymentSnapshots(); err != nil {
		return err
	}
	if err := migrateTopUpSources(); err != nil {
		return err
	}
	if err := removePostgresRedundantIndexes(DB); err != nil {
		common.SysLog("optional PostgreSQL index cleanup skipped: " + err.Error())
	}
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		if err := ensureLotteryTableSQLite(); err != nil {
			return err
		}
		if err := ensureSubscriptionPlanTableSQLite(); err != nil {
			return err
		}
	} else {
		if err := DB.AutoMigrate(&SubscriptionPlan{}); err != nil {
			return err
		}
	}
	return nil
}

func migrateDBFast() error {
	if err := migrateTokenModelLimitsToText(); err != nil {
		return err
	}

	var wg sync.WaitGroup

	migrations := []struct {
		model interface{}
		name  string
	}{
		{&Channel{}, "Channel"},
		{&Token{}, "Token"},
		{&User{}, "User"},
		{&ContentAuditPolicy{}, "ContentAuditPolicy"},
		{&UpstreamRiskRecord{}, "UpstreamRiskRecord"},
		{&UpstreamRiskPayload{}, "UpstreamRiskPayload"},
		{&ContentAuditRecord{}, "ContentAuditRecord"},
		{&ContentAuditSequence{}, "ContentAuditSequence"},
		{&StoredBlob{}, "StoredBlob"},
		{&PasskeyCredential{}, "PasskeyCredential"},
		{&Option{}, "Option"},
		{&Redemption{}, "Redemption"},
		{&Ability{}, "Ability"},
		{&Log{}, "Log"},
		{&Midjourney{}, "Midjourney"},
		{&TopUp{}, "TopUp"},
		{&QuotaData{}, "QuotaData"},
		{&Task{}, "Task"},
		{&Model{}, "Model"},
		{&Vendor{}, "Vendor"},
		{&PrefillGroup{}, "PrefillGroup"},
		{&Setup{}, "Setup"},
		{&TwoFA{}, "TwoFA"},
		{&TwoFABackupCode{}, "TwoFABackupCode"},
		{&Checkin{}, "Checkin"},
		{&SubscriptionOrder{}, "SubscriptionOrder"},
		{&UserSubscription{}, "UserSubscription"},
		{&InvoiceApplication{}, "InvoiceApplication"},
		{&InvoiceApplicationItem{}, "InvoiceApplicationItem"},
		{&Ticket{}, "Ticket"},
		{&TicketMessage{}, "TicketMessage"},
		{&TicketAttachment{}, "TicketAttachment"},
		{&SubscriptionPreConsumeRecord{}, "SubscriptionPreConsumeRecord"},
		{&CustomOAuthProvider{}, "CustomOAuthProvider"},
		{&UserOAuthBinding{}, "UserOAuthBinding"},
		{&PerfMetric{}, "PerfMetric"},
		{&SystemInstance{}, "SystemInstance"},
		{&SystemTask{}, "SystemTask"},
		{&SystemTaskLock{}, "SystemTaskLock"},
		{&LotteryRound{}, "LotteryRound"},
		{&LotteryPrize{}, "LotteryPrize"},
		{&LotteryEntry{}, "LotteryEntry"},
	}
	if !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		migrations = append(migrations, struct {
			model interface{}
			name  string
		}{&Lottery{}, "Lottery"})
	}
	// 动态计算migration数量，确保errChan缓冲区足够大
	errChan := make(chan error, len(migrations))

	for _, m := range migrations {
		wg.Add(1)
		go func(model interface{}, name string) {
			defer wg.Done()
			if err := DB.AutoMigrate(model); err != nil {
				errChan <- fmt.Errorf("failed to migrate %s: %v", name, err)
			}
		}(m.model, m.name)
	}

	// Wait for all migrations to complete
	wg.Wait()
	close(errChan)

	// Check for any errors
	for err := range errChan {
		if err != nil {
			return err
		}
	}
	if err := migrateLegacyPersistentBlobs(); err != nil {
		return err
	}
	if err := dropLegacyPersistentFileColumns(); err != nil {
		return err
	}
	if err := normalizeTicketActiveSlotIndex(); err != nil {
		return err
	}
	if err := dropInvoiceApplicationUserConstraint(); err != nil {
		return err
	}
	if err := normalizeInvoiceApplicationIndex(); err != nil {
		return err
	}
	if err := normalizeInvoiceApplicationItemIndex(); err != nil {
		return err
	}
	if err := migrateInvoicePaymentSnapshots(); err != nil {
		return err
	}
	if err := migrateTopUpSources(); err != nil {
		return err
	}
	if err := removePostgresRedundantIndexes(DB); err != nil {
		common.SysLog("optional PostgreSQL index cleanup skipped: " + err.Error())
	}
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		if err := ensureLotteryTableSQLite(); err != nil {
			return err
		}
		if err := ensureSubscriptionPlanTableSQLite(); err != nil {
			return err
		}
	} else {
		if err := DB.AutoMigrate(&SubscriptionPlan{}); err != nil {
			return err
		}
	}
	return nil
}

// dropLegacyPersistentFileColumns removes columns from the former file-backed
// storage contract. Attachments, invoice PDFs, and audit details now live
// exclusively in stored_blobs, so retaining those columns would leave a
// misleading second storage contract in the schema.
func dropLegacyPersistentFileColumns() error {
	legacyColumns := []struct {
		model interface{}
		table string
		name  string
	}{
		{&legacyTicketAttachment{}, "ticket_attachments", "storage_name"},
		{&legacyInvoiceApplication{}, "invoice_applications", "pdf_path"},
		{&legacyContentAuditRecord{}, "content_audit_records", "encrypted_details"},
	}
	for _, legacy := range legacyColumns {
		hasColumn, err := databaseHasColumn(legacy.model, legacy.name)
		if err != nil {
			return err
		}
		if !hasColumn {
			continue
		}
		if err := dropDatabaseColumn(legacy.model, legacy.table, legacy.name); err != nil {
			return fmt.Errorf("drop legacy persistent file column %s: %w", legacy.name, err)
		}
	}
	return nil
}

func dropDatabaseColumn(model interface{}, table, column string) error {
	if DB == nil {
		return errors.New("database is not initialized")
	}
	if DB.Dialector.Name() == string(common.DatabaseTypeSQLite) {
		return dropSQLiteColumn(table, column)
	}
	quote := "`"
	if DB.Dialector.Name() == string(common.DatabaseTypePostgreSQL) {
		quote = `"`
	}
	return DB.Exec("ALTER TABLE " + quote + table + quote + " DROP COLUMN " + quote + column + quote).Error
}

func sqlitePragmaLiteral(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}

func sqliteIdentifier(value string) string {
	return "`" + strings.ReplaceAll(value, "`", "``") + "`"
}

// dropSQLiteColumn rebuilds a table because the SQLite driver used by this
// project intentionally does not implement ALTER TABLE ... DROP COLUMN. The
// rebuild keeps all rows, inline constraints, indexes, and triggers that do
// not depend on the removed column. It is used only during startup migrations,
// before the application begins serving requests.
func dropSQLiteColumn(table, column string) error {
	type schemaObject struct {
		ObjectType string `gorm:"column:type"`
		Name       string `gorm:"column:name"`
		SQL        string `gorm:"column:sql"`
	}
	var tableSQL string
	if err := DB.Raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&tableSQL).Error; err != nil {
		return fmt.Errorf("read SQLite schema for %s: %w", table, err)
	}
	if strings.TrimSpace(tableSQL) == "" {
		return fmt.Errorf("SQLite table %s has no schema", table)
	}
	open, close, err := sqliteOuterParens(tableSQL)
	if err != nil {
		return fmt.Errorf("parse SQLite schema for %s: %w", table, err)
	}
	definitions := splitSQLiteDefinitions(tableSQL[open+1 : close])
	if len(definitions) == 0 {
		return fmt.Errorf("SQLite table %s has no column definitions", table)
	}
	filteredDefinitions := make([]string, 0, len(definitions))
	removed := false
	for _, definition := range definitions {
		name, quoted := sqliteDefinitionName(definition)
		if quoted && strings.EqualFold(name, column) {
			removed = true
			continue
		}
		filteredDefinitions = append(filteredDefinitions, definition)
	}
	if !removed {
		return nil
	}

	var columns []struct {
		Name string `gorm:"column:name"`
	}
	if err := DB.Raw("PRAGMA table_info(" + sqlitePragmaLiteral(table) + ")").Scan(&columns).Error; err != nil {
		return fmt.Errorf("list SQLite columns for %s: %w", table, err)
	}
	columnNames := make([]string, 0, len(columns))
	for _, item := range columns {
		if !strings.EqualFold(item.Name, column) {
			columnNames = append(columnNames, sqliteIdentifier(item.Name))
		}
	}
	if len(columnNames) == 0 {
		return fmt.Errorf("cannot remove the only column %s from SQLite table %s", column, table)
	}

	var objects []schemaObject
	if err := DB.Raw("SELECT type, name, sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name", table).Scan(&objects).Error; err != nil {
		return fmt.Errorf("read SQLite dependent objects for %s: %w", table, err)
	}
	var sequenceTableCount int64
	if err := DB.Raw("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").Scan(&sequenceTableCount).Error; err != nil {
		return fmt.Errorf("check SQLite sequence table: %w", err)
	}
	var sequenceValue int64
	hasSequenceValue := false
	if sequenceTableCount > 0 {
		var sequenceRows int64
		if err := DB.Raw("SELECT count(*) FROM sqlite_sequence WHERE name = ?", table).Scan(&sequenceRows).Error; err != nil {
			return fmt.Errorf("read SQLite sequence for %s: %w", table, err)
		}
		if sequenceRows > 0 {
			if err := DB.Raw("SELECT seq FROM sqlite_sequence WHERE name = ?", table).Scan(&sequenceValue).Error; err != nil {
				return fmt.Errorf("read SQLite sequence value for %s: %w", table, err)
			}
			hasSequenceValue = true
		}
	}
	dependent := strings.ToLower(column)
	for _, object := range objects {
		if object.ObjectType == "trigger" && strings.Contains(strings.ToLower(object.SQL), dependent) {
			return fmt.Errorf("SQLite trigger %s depends on removed column %s", object.Name, column)
		}
	}
	indexesToSkip := make(map[string]bool)
	for _, object := range objects {
		if object.ObjectType != "index" {
			continue
		}
		var indexedColumns []struct {
			Name string `gorm:"column:name"`
		}
		if err := DB.Raw("PRAGMA index_info(" + sqlitePragmaLiteral(object.Name) + ")").Scan(&indexedColumns).Error; err != nil {
			return fmt.Errorf("inspect SQLite index %s: %w", object.Name, err)
		}
		for _, indexedColumn := range indexedColumns {
			if strings.EqualFold(indexedColumn.Name, column) {
				indexesToSkip[object.Name] = true
				break
			}
		}
	}

	newTable := table + "__drop_column_tmp"
	newTableSQL, err := sqliteRenameCreateTable(tableSQL[:open]+"("+strings.Join(filteredDefinitions, ",")+")"+tableSQL[close+1:], table, newTable)
	if err != nil {
		return err
	}
	insertColumns := strings.Join(columnNames, ",")
	rebuild := func(tx *gorm.DB) error {
		if err := tx.Exec("DROP TABLE IF EXISTS " + sqliteIdentifier(newTable)).Error; err != nil {
			return err
		}
		if err := tx.Exec(newTableSQL).Error; err != nil {
			return fmt.Errorf("create SQLite replacement table %s: %w", table, err)
		}
		copySQL := "INSERT INTO " + sqliteIdentifier(newTable) + " (" + insertColumns + ") SELECT " + insertColumns + " FROM " + sqliteIdentifier(table)
		if err := tx.Exec(copySQL).Error; err != nil {
			return fmt.Errorf("copy SQLite table %s: %w", table, err)
		}
		if err := tx.Exec("DROP TABLE " + sqliteIdentifier(table)).Error; err != nil {
			return fmt.Errorf("drop SQLite table %s: %w", table, err)
		}
		if err := tx.Exec("ALTER TABLE " + sqliteIdentifier(newTable) + " RENAME TO " + sqliteIdentifier(table)).Error; err != nil {
			return fmt.Errorf("rename SQLite replacement table %s: %w", table, err)
		}
		if hasSequenceValue {
			if err := tx.Exec("DELETE FROM sqlite_sequence WHERE name = ?", table).Error; err != nil {
				return fmt.Errorf("restore SQLite sequence for %s: %w", table, err)
			}
			if err := tx.Exec("INSERT INTO sqlite_sequence(name, seq) VALUES (?, ?)", table, sequenceValue).Error; err != nil {
				return fmt.Errorf("write SQLite sequence for %s: %w", table, err)
			}
		}
		for _, object := range objects {
			if object.ObjectType == "index" && indexesToSkip[object.Name] {
				continue
			}
			if err := tx.Exec(object.SQL).Error; err != nil {
				return fmt.Errorf("recreate SQLite %s %s: %w", object.ObjectType, object.Name, err)
			}
		}
		return nil
	}
	// SQLite's foreign_keys pragma is connection-scoped and cannot be changed
	// while a transaction is active. Pin one connection, disable enforcement
	// before BEGIN so dropping the old table cannot cascade-delete rows in
	// referencing tables, and restore the previous setting after commit.
	return rebuildSQLiteTable(rebuild)
}

func rebuildSQLiteTable(work func(*gorm.DB) error) error {
	if DB == nil {
		return errors.New("database is not initialized")
	}
	return DB.Connection(func(conn *gorm.DB) (result error) {
		var enabled int
		if err := conn.Raw("PRAGMA foreign_keys").Scan(&enabled).Error; err != nil {
			return fmt.Errorf("read SQLite foreign_keys setting: %w", err)
		}
		if enabled != 0 {
			defer func() {
				if err := conn.Exec("PRAGMA foreign_keys = ON").Error; err != nil {
					result = errors.Join(result, fmt.Errorf("restore SQLite foreign_keys after table rebuild: %w", err))
				}
			}()
			if err := conn.Exec("PRAGMA foreign_keys = OFF").Error; err != nil {
				return fmt.Errorf("disable SQLite foreign_keys for table rebuild: %w", err)
			}
			var current int
			if err := conn.Raw("PRAGMA foreign_keys").Scan(&current).Error; err != nil {
				return fmt.Errorf("verify SQLite foreign_keys setting: %w", err)
			}
			if current != 0 {
				return errors.New("SQLite foreign_keys cannot be disabled inside an active transaction")
			}
		}
		return conn.Transaction(func(tx *gorm.DB) error {
			if err := work(tx); err != nil {
				return err
			}
			// Verify before COMMIT so a constraint depending on the removed
			// column rolls back the complete rebuild, preserving its old rows.
			rows, err := tx.Raw("PRAGMA foreign_key_check").Rows()
			if err != nil {
				return fmt.Errorf("check SQLite foreign keys after table rebuild: %w", err)
			}
			defer rows.Close()
			if rows.Next() {
				return errors.New("SQLite table rebuild would leave invalid foreign key references")
			}
			if err := rows.Err(); err != nil {
				return fmt.Errorf("check SQLite foreign keys after table rebuild: %w", err)
			}
			return nil
		})
	})
}

func sqliteOuterParens(sql string) (int, int, error) {
	open := -1
	depth := 0
	quote := byte(0)
	for i := 0; i < len(sql); i++ {
		ch := sql[i]
		if quote != 0 {
			if ch == quote {
				if i+1 < len(sql) && sql[i+1] == quote {
					i++
					continue
				}
				quote = 0
			}
			continue
		}
		switch ch {
		case '`', '\'', '"':
			quote = ch
		case '[':
			quote = ']'
		case '(':
			if open == -1 {
				open = i
			}
			depth++
		case ')':
			if open != -1 {
				depth--
				if depth == 0 {
					return open, i, nil
				}
			}
		}
	}
	return 0, 0, errors.New("unbalanced parentheses")
}

func splitSQLiteDefinitions(body string) []string {
	definitions := make([]string, 0, 8)
	start := 0
	depth := 0
	quote := byte(0)
	for i := 0; i < len(body); i++ {
		ch := body[i]
		if quote != 0 {
			if ch == quote {
				if i+1 < len(body) && body[i+1] == quote {
					i++
					continue
				}
				quote = 0
			}
			continue
		}
		switch ch {
		case '`', '\'', '"':
			quote = ch
		case '[':
			quote = ']'
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				if definition := strings.TrimSpace(body[start:i]); definition != "" {
					definitions = append(definitions, definition)
				}
				start = i + 1
			}
		}
	}
	if definition := strings.TrimSpace(body[start:]); definition != "" {
		definitions = append(definitions, definition)
	}
	return definitions
}

func sqliteDefinitionName(definition string) (string, bool) {
	definition = strings.TrimSpace(definition)
	if definition == "" {
		return "", false
	}
	if definition[0] == '`' || definition[0] == '\'' || definition[0] == '"' {
		quote := definition[0]
		end := strings.IndexByte(definition[1:], quote)
		if end < 0 {
			return "", false
		}
		return definition[1 : end+1], true
	}
	if definition[0] == '[' {
		end := strings.IndexByte(definition[1:], ']')
		if end < 0 {
			return "", false
		}
		return definition[1 : end+1], true
	}
	fields := strings.Fields(definition)
	if len(fields) == 0 {
		return "", false
	}
	switch strings.ToLower(fields[0]) {
	case "primary", "constraint", "unique", "check", "foreign":
		return "", false
	default:
		return strings.Trim(fields[0], "`'\""), true
	}
}

func sqliteRenameCreateTable(sql, oldTable, newTable string) (string, error) {
	open, _, err := sqliteOuterParens(sql)
	if err != nil {
		return "", err
	}
	prefix := sql[:open]
	for _, quote := range []string{"`", "'", `"`, "["} {
		closeQuote := quote
		if quote == "[" {
			closeQuote = "]"
		}
		oldName := quote + oldTable + closeQuote
		if index := strings.Index(prefix, oldName); index >= 0 {
			return prefix[:index] + sqliteIdentifier(newTable) + prefix[index+len(oldName):] + sql[open:], nil
		}
	}
	index := strings.LastIndex(strings.ToLower(prefix), strings.ToLower(oldTable))
	if index < 0 {
		return "", fmt.Errorf("SQLite table %s is missing from CREATE TABLE statement", oldTable)
	}
	return prefix[:index] + sqliteIdentifier(newTable) + prefix[index+len(oldTable):] + sql[open:], nil
}

// databaseHasColumn inspects the actual table schema instead of asking GORM
// to resolve a field from the current runtime model. The legacy columns are
// intentionally absent from those models, so Migrator.HasColumn would always
// report false even when an older database still contains the column.
func databaseHasColumn(model interface{}, name string) (bool, error) {
	if DB == nil {
		return false, errors.New("database is not initialized")
	}
	columns, err := DB.Migrator().ColumnTypes(model)
	if err != nil {
		return false, fmt.Errorf("inspect database column %s: %w", name, err)
	}
	for _, column := range columns {
		if strings.EqualFold(column.Name(), name) {
			return true, nil
		}
	}
	return false, nil
}

const invoiceApplicationIndexMigrationKey = "InvoiceApplicationIndexMigrationV1"

// Invoice applications are financial records and remain available after an
// account is hard-deleted. Older schemas created a user foreign key that made
// account deletion fail, so remove it before applying invoice index migrations.
func dropInvoiceApplicationUserConstraint() error {
	migrator := DB.Migrator()
	const constraintName = "fk_invoice_applications_user"
	if !migrator.HasConstraint(&InvoiceApplication{}, constraintName) {
		return nil
	}
	return migrator.DropConstraint(&InvoiceApplication{}, constraintName)
}

// normalizeInvoiceApplicationIndex removes the original unique monthly index
// once. Rebuilding it on every startup causes avoidable schema locks.
func normalizeInvoiceApplicationIndex() error {
	var migration Option
	err := DB.Where(&Option{Key: invoiceApplicationIndexMigrationKey}).First(&migration).Error
	if err == nil && migration.Value == "completed" {
		return nil
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	migrator := DB.Migrator()
	if migrator.HasIndex(&InvoiceApplication{}, "idx_user_invoice_month") {
		if err := migrator.DropIndex(&InvoiceApplication{}, "idx_user_invoice_month"); err != nil {
			return err
		}
	}
	if err := migrator.CreateIndex(&InvoiceApplication{}, "idx_user_invoice_month"); err != nil {
		return err
	}
	return DB.Save(&Option{Key: invoiceApplicationIndexMigrationKey, Value: "completed"}).Error
}

const invoiceItemActiveSlotMigrationKey = "InvoiceItemActiveSlotMigrationV2"

func normalizeInvoiceApplicationItemIndex() error {
	migrator := DB.Migrator()
	if migrator.HasIndex(&InvoiceApplicationItem{}, "idx_invoice_subscription") {
		if err := migrator.DropIndex(&InvoiceApplicationItem{}, "idx_invoice_subscription"); err != nil {
			return err
		}
	}
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).
		Create(&Option{Key: invoiceItemActiveSlotMigrationKey, Value: "pending"}).Error; err != nil {
		return err
	}

	migrated := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Only a pending marker can be claimed. A concurrent transaction waits
		// for this row and then observes running/completed, so it exits without
		// repeating the data rewrite.
		claim := tx.Model(&Option{}).
			Where(commonKeyCol+" = ? AND value = ?", invoiceItemActiveSlotMigrationKey, "pending").
			Update("value", "running")
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected == 0 {
			return nil
		}

		type activeItem struct {
			Id                 int
			UserSubscriptionId int
		}
		var activeItems []activeItem
		if err := tx.Table("invoice_application_items AS iai").
			Select("iai.id, iai.user_subscription_id").
			Joins("JOIN invoice_applications ia ON ia.id = iai.invoice_application_id").
			Where("ia.status IN ?", []string{InvoiceApplicationStatusPending, InvoiceApplicationStatusCompleted}).
			Order("iai.user_subscription_id ASC, ia.created_at DESC, ia.id DESC, iai.id DESC").
			Find(&activeItems).Error; err != nil {
			return err
		}

		// Clear every slot first. Rejected applications must never block a new
		// request, and this also makes duplicate legacy rows safe to repair.
		if err := tx.Model(&InvoiceApplicationItem{}).
			Where("active_slot IS NOT NULL").UpdateColumn("active_slot", nil).Error; err != nil {
			return err
		}
		winnerIds := make([]int, 0, len(activeItems))
		seenSubscriptions := make(map[int]struct{}, len(activeItems))
		for _, item := range activeItems {
			if _, exists := seenSubscriptions[item.UserSubscriptionId]; exists {
				continue
			}
			seenSubscriptions[item.UserSubscriptionId] = struct{}{}
			winnerIds = append(winnerIds, item.Id)
		}
		for start := 0; start < len(winnerIds); start += ticketMigrationBatchSize {
			end := min(start+ticketMigrationBatchSize, len(winnerIds))
			if err := tx.Model(&InvoiceApplicationItem{}).
				Where("id IN ?", winnerIds[start:end]).UpdateColumn("active_slot", 1).Error; err != nil {
				return err
			}
		}

		complete := tx.Model(&Option{}).
			Where(commonKeyCol+" = ? AND value = ?", invoiceItemActiveSlotMigrationKey, "running").
			Update("value", "completed")
		if complete.Error != nil {
			return complete.Error
		}
		if complete.RowsAffected != 1 {
			return errors.New("invoice item active-slot migration lost its database lock")
		}
		migrated = true
		return nil
	})
	if err != nil {
		return err
	}

	migrator = DB.Migrator()
	if !migrator.HasIndex(&invoiceApplicationItemIndex{}, "idx_invoice_subscription_active") {
		if err := migrator.CreateIndex(&invoiceApplicationItemIndex{}, "idx_invoice_subscription_active"); err != nil {
			// A failed index build must be retried after the data is normalized.
			_ = DB.Model(&Option{}).Where(commonKeyCol+" = ?", invoiceItemActiveSlotMigrationKey).Update("value", "pending").Error
			return err
		}
	}
	if migrated {
		common.SysLog("invoice application item active-slot migration completed")
	}
	return nil
}

const invoicePaymentSnapshotMigrationKey = "InvoicePaymentSnapshotMigrationV1"

// migrateInvoicePaymentSnapshots deliberately does not infer money from quota
// or loosely match old subscriptions to orders. Existing subscriptions cannot
// be proven to have a specific paid amount, and pending applications created
// from the old quota-based amount must be resubmitted from a verified purchase.
func migrateInvoicePaymentSnapshots() error {
	if err := DB.Clauses(clause.OnConflict{DoNothing: true}).
		Create(&Option{Key: invoicePaymentSnapshotMigrationKey, Value: "pending"}).Error; err != nil {
		return err
	}

	migrated := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		// The conditional write is the cross-process migration lock. A second
		// node waits for this transaction and then observes the completed value.
		claim := tx.Model(&Option{}).
			Where(commonKeyCol+" = ? AND value = ?", invoicePaymentSnapshotMigrationKey, "pending").
			Update("value", "running")
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected == 0 {
			return nil
		}

		// Bound destructive normalization to rows that existed when this node
		// acquired the migration lock. New paid snapshots remain untouched.
		var maxOrderId, maxSubscriptionId, maxRedemptionId, maxApplicationId, maxItemId int
		for _, boundary := range []struct {
			model interface{}
			value *int
		}{
			{model: &SubscriptionOrder{}, value: &maxOrderId},
			{model: &UserSubscription{}, value: &maxSubscriptionId},
			{model: &Redemption{}, value: &maxRedemptionId},
			{model: &InvoiceApplication{}, value: &maxApplicationId},
			{model: &InvoiceApplicationItem{}, value: &maxItemId},
		} {
			if err := tx.Model(boundary.model).Select("COALESCE(MAX(id), 0)").Scan(boundary.value).Error; err != nil {
				return err
			}
		}

		var pendingOrders []SubscriptionOrder
		if err := tx.Select("id", "plan_id", "money", "payment_provider").
			Where("id <= ? AND status = ? AND expected_amount_micros = 0", maxOrderId, common.TopUpStatusPending).
			Find(&pendingOrders).Error; err != nil {
			return err
		}
		stripePlanCurrencies := make(map[int]string)
		for _, order := range pendingOrders {
			currency := ""
			switch order.PaymentProvider {
			case PaymentProviderEpay:
				currency = "CNY"
			case PaymentProviderWechat:
				currency = "CNY"
			case PaymentProviderStripe:
				planCurrency, ok := stripePlanCurrencies[order.PlanId]
				if !ok {
					if err := tx.Model(&SubscriptionPlan{}).Select("currency").Where("id = ?", order.PlanId).Scan(&planCurrency).Error; err != nil {
						return err
					}
					stripePlanCurrencies[order.PlanId] = planCurrency
				}
				normalizedCurrency, err := normalizeSubscriptionPaymentCurrency(planCurrency)
				if err != nil {
					continue
				}
				currency = normalizedCurrency
			case PaymentProviderWaffoPancake:
				currency = "USD"
			case PaymentProviderCreem:
				// Legacy Creem checkouts selected USD/CNY from the display
				// setting, which may have changed since checkout creation.
			default:
				continue
			}
			parseCurrency := currency
			if parseCurrency == "" {
				parseCurrency = "USD"
			}
			// Match the two-decimal amount used when these legacy checkouts were
			// created; decimal re-rounding can differ for values such as 1.005.
			snapshot, err := NewSubscriptionPaymentFromMajorUnits(strconv.FormatFloat(order.Money, 'f', 2, 64), parseCurrency)
			if err != nil {
				continue
			}
			if err := tx.Model(&SubscriptionOrder{}).Where("id = ? AND expected_amount_micros = 0", order.Id).
				Updates(map[string]interface{}{
					"expected_amount_micros": snapshot.AmountMicros,
					"expected_currency":      currency,
				}).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&UserSubscription{}).
			Where("id <= ?", maxSubscriptionId).
			Where("invoice_eligible = ? OR invoice_eligible IS NULL OR paid_amount_micros <> ? OR paid_amount_micros IS NULL OR paid_currency <> ? OR paid_currency IS NULL", true, int64(0), "").
			Updates(map[string]interface{}{
				"invoice_eligible":   false,
				"paid_amount_micros": int64(0),
				"paid_currency":      "",
			}).Error; err != nil {
			return err
		}
		if err := tx.Model(&Redemption{}).
			Where("id <= ?", maxRedemptionId).
			Where("invoice_eligible = ? OR invoice_eligible IS NULL", true).
			Update("invoice_eligible", false).Error; err != nil {
			return err
		}
		if err := tx.Model(&InvoiceApplication{}).
			Where("id <= ?", maxApplicationId).
			Where("total_amount_micros <> ? OR total_amount_micros IS NULL OR currency <> ? OR currency IS NULL", int64(0), "").
			Updates(map[string]interface{}{
				"total_amount_micros": int64(0),
				"currency":            "",
			}).Error; err != nil {
			return err
		}
		if err := tx.Model(&InvoiceApplicationItem{}).
			Where("id <= ?", maxItemId).
			Where("paid_amount_micros <> ? OR paid_amount_micros IS NULL OR currency <> ? OR currency IS NULL", int64(0), "").
			Updates(map[string]interface{}{
				"paid_amount_micros": int64(0),
				"currency":           "",
			}).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		if err := tx.Model(&InvoiceApplication{}).
			Where("id <= ? AND status = ?", maxApplicationId, InvoiceApplicationStatusPending).
			Updates(map[string]interface{}{
				"status":           InvoiceApplicationStatusRejected,
				"rejection_reason": "Legacy application has no verifiable payment amount; please submit a new request.",
				"rejected_at":      now,
				"rejected_by":      0,
				"updated_at":       now,
			}).Error; err != nil {
			return err
		}
		rejectedApplicationIds := tx.Model(&InvoiceApplication{}).
			Select("id").Where("id <= ? AND status = ?", maxApplicationId, InvoiceApplicationStatusRejected)
		if err := tx.Model(&InvoiceApplicationItem{}).
			Where("id <= ? AND active_slot IS NOT NULL AND invoice_application_id IN (?)", maxItemId, rejectedApplicationIds).
			Update("active_slot", nil).Error; err != nil {
			return err
		}
		complete := tx.Model(&Option{}).
			Where(commonKeyCol+" = ? AND value = ?", invoicePaymentSnapshotMigrationKey, "running").
			Update("value", "completed")
		if complete.Error != nil {
			return complete.Error
		}
		if complete.RowsAffected != 1 {
			return errors.New("invoice payment snapshot migration lost its database lock")
		}
		migrated = true
		return nil
	})
	if err != nil {
		return err
	}
	if migrated {
		common.SysLog("invoice payment snapshot migration completed")
	}
	return nil
}

const topUpSourceMigrationKey = "TopUpSourceMigrationV1"

func migrateTopUpSources() error {
	var migration Option
	err := DB.Where(&Option{Key: topUpSourceMigrationKey}).First(&migration).Error
	if err == nil && migration.Value == "completed" {
		return nil
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if err := DB.Model(&TopUp{}).Where("source = ? OR source IS NULL", "").Update("source", TopUpSourceRecharge).Error; err != nil {
		return err
	}
	subscriptionTradeNos := DB.Model(&SubscriptionOrder{}).Select("trade_no")
	if err := DB.Model(&TopUp{}).Where("trade_no IN (?)", subscriptionTradeNos).
		Where("source <> ? OR source IS NULL", TopUpSourceSubscription).
		Update("source", TopUpSourceSubscription).Error; err != nil {
		return err
	}
	var paidCurrencies []string
	if err := DB.Model(&SubscriptionOrder{}).Where("paid_currency <> ?", "").
		Distinct("paid_currency").Pluck("paid_currency", &paidCurrencies).Error; err != nil {
		return err
	}
	for _, currency := range paidCurrencies {
		tradeNos := DB.Model(&SubscriptionOrder{}).Select("trade_no").Where("paid_currency = ?", currency)
		if err := DB.Model(&TopUp{}).Where("trade_no IN (?)", tradeNos).
			Where("currency <> ? OR currency IS NULL", currency).
			Update("currency", currency).Error; err != nil {
			return err
		}
	}
	return DB.Save(&Option{Key: topUpSourceMigrationKey, Value: "completed"}).Error
}

func migrateLOGDB() error {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return migrateClickHouseLogDB()
	}
	if err := LOG_DB.AutoMigrate(&Log{}); err != nil {
		return err
	}
	return nil
}

func migrateClickHouseLogDB() error {
	ttlDays := clickHouseLogTTLDays()
	if err := LOG_DB.Exec(clickHouseLogCreateTableSQL(ttlDays)).Error; err != nil {
		return err
	}
	return syncClickHouseLogTTL(ttlDays)
}

func clickHouseLogTTLDays() int {
	ttlDays := common.GetEnvOrDefault("LOG_SQL_CLICKHOUSE_TTL_DAYS", 0)
	if ttlDays < 0 {
		return 0
	}
	return ttlDays
}

func clickHouseLogTTLExpression(ttlDays int) string {
	if ttlDays <= 0 {
		return ""
	}
	return fmt.Sprintf("toDateTime(created_at) + INTERVAL %d DAY DELETE", ttlDays)
}

func clickHouseLogTTLClause(ttlDays int) string {
	expression := clickHouseLogTTLExpression(ttlDays)
	if expression == "" {
		return ""
	}
	return "\nTTL " + expression
}

func clickHouseLogCreateTableSQL(ttlDays int) string {
	return fmt.Sprintf(`
CREATE TABLE IF NOT EXISTS logs (
	id Int64 DEFAULT 0,
	user_id Int32 DEFAULT 0,
	created_at Int64 DEFAULT 0,
	type Int32 DEFAULT 0,
	content String DEFAULT '',
	username String DEFAULT '',
	token_name String DEFAULT '',
	model_name String DEFAULT '',
	quota Int32 DEFAULT 0,
	prompt_tokens Int32 DEFAULT 0,
	completion_tokens Int32 DEFAULT 0,
	use_time Int32 DEFAULT 0,
	is_stream UInt8 DEFAULT 0,
	channel_id Int32 DEFAULT 0,
	token_id Int32 DEFAULT 0,
	`+"`group`"+` String DEFAULT '',
	ip String DEFAULT '',
	request_id String DEFAULT '',
	upstream_request_id String DEFAULT '',
	other String DEFAULT ''
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(toDateTime(created_at))
ORDER BY (created_at, request_id)%s`, clickHouseLogTTLClause(ttlDays))
}

func syncClickHouseLogTTL(ttlDays int) error {
	expression := clickHouseLogTTLExpression(ttlDays)
	if expression != "" {
		return LOG_DB.Exec("ALTER TABLE logs MODIFY TTL " + expression).Error
	}

	hasTTL, err := clickHouseLogTableHasTTL()
	if err != nil {
		return err
	}
	if !hasTTL {
		return nil
	}
	return LOG_DB.Exec("ALTER TABLE logs REMOVE TTL").Error
}

func clickHouseLogTableHasTTL() (bool, error) {
	var createTableSQL string
	if err := LOG_DB.Raw("SHOW CREATE TABLE logs").Scan(&createTableSQL).Error; err != nil {
		return false, err
	}
	return clickHouseCreateTableHasTTL(createTableSQL), nil
}

func clickHouseCreateTableHasTTL(createTableSQL string) bool {
	upperSQL := strings.ToUpper(createTableSQL)
	return strings.Contains(upperSQL, "\nTTL ") || strings.Contains(upperSQL, " TTL ")
}

type sqliteColumnDef struct {
	Name string
	DDL  string
}

func ensureLotteryTableSQLite() error {
	if !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return nil
	}
	tableName := "lotteries"
	if !DB.Migrator().HasTable(tableName) {
		createSQL := `CREATE TABLE ` + "`" + tableName + "`" + ` (
` + "`id`" + ` integer,
` + "`title`" + ` varchar(128) NOT NULL,
` + "`description`" + ` text,
` + "`prize_name`" + ` varchar(128) NOT NULL,
` + "`mode`" + ` varchar(16) NOT NULL DEFAULT 'once',
` + "`status`" + ` integer NOT NULL DEFAULT 1,
` + "`winner_count`" + ` integer NOT NULL DEFAULT 1,
` + "`prize_per_winner`" + ` integer NOT NULL DEFAULT 1,
` + "`require_recharge`" + ` numeric DEFAULT false,
` + "`min_recharge_amount`" + ` decimal(10,6) NOT NULL DEFAULT 0,
` + "`recharge_window_days`" + ` integer NOT NULL DEFAULT 0,
` + "`count_redemption_as_recharge`" + ` numeric DEFAULT false,
` + "`min_account_age_days`" + ` integer NOT NULL DEFAULT 0,
` + "`min_request_count`" + ` integer NOT NULL DEFAULT 0,
` + "`require_email_verified`" + ` numeric DEFAULT false,
` + "`registration_start`" + ` integer,
` + "`registration_end`" + ` integer,
` + "`draw_time`" + ` integer,
` + "`schedule_weekdays`" + ` varchar(32) DEFAULT '',
` + "`schedule_start_time`" + ` varchar(5) DEFAULT '',
` + "`schedule_end_time`" + ` varchar(5) DEFAULT '',
` + "`schedule_draw_time`" + ` varchar(5) DEFAULT '',
` + "`created_by`" + ` integer,
` + "`created_at`" + ` integer,
` + "`updated_at`" + ` integer,
` + "`deleted_at`" + ` datetime,
PRIMARY KEY (` + "`id`" + `)
)`
		if err := DB.Exec(createSQL).Error; err != nil {
			return err
		}
	} else {
		var cols []struct {
			Name string `gorm:"column:name"`
		}
		if err := DB.Raw("PRAGMA table_info(`" + tableName + "`)").Scan(&cols).Error; err != nil {
			return err
		}
		existing := make(map[string]struct{}, len(cols))
		for _, c := range cols {
			existing[c.Name] = struct{}{}
		}
		required := []sqliteColumnDef{
			{Name: "title", DDL: "`title` varchar(128) DEFAULT ''"},
			{Name: "description", DDL: "`description` text"},
			{Name: "prize_name", DDL: "`prize_name` varchar(128) DEFAULT ''"},
			{Name: "mode", DDL: "`mode` varchar(16) NOT NULL DEFAULT 'once'"},
			{Name: "status", DDL: "`status` integer NOT NULL DEFAULT 1"},
			{Name: "winner_count", DDL: "`winner_count` integer NOT NULL DEFAULT 1"},
			{Name: "prize_per_winner", DDL: "`prize_per_winner` integer NOT NULL DEFAULT 1"},
			{Name: "require_recharge", DDL: "`require_recharge` numeric DEFAULT false"},
			{Name: "min_recharge_amount", DDL: "`min_recharge_amount` decimal(10,6) NOT NULL DEFAULT 0"},
			{Name: "recharge_window_days", DDL: "`recharge_window_days` integer NOT NULL DEFAULT 0"},
			{Name: "count_redemption_as_recharge", DDL: "`count_redemption_as_recharge` numeric DEFAULT false"},
			{Name: "min_account_age_days", DDL: "`min_account_age_days` integer NOT NULL DEFAULT 0"},
			{Name: "min_request_count", DDL: "`min_request_count` integer NOT NULL DEFAULT 0"},
			{Name: "require_email_verified", DDL: "`require_email_verified` numeric DEFAULT false"},
			{Name: "registration_start", DDL: "`registration_start` integer"},
			{Name: "registration_end", DDL: "`registration_end` integer"},
			{Name: "draw_time", DDL: "`draw_time` integer"},
			{Name: "schedule_weekdays", DDL: "`schedule_weekdays` varchar(32) DEFAULT ''"},
			{Name: "schedule_start_time", DDL: "`schedule_start_time` varchar(5) DEFAULT ''"},
			{Name: "schedule_end_time", DDL: "`schedule_end_time` varchar(5) DEFAULT ''"},
			{Name: "schedule_draw_time", DDL: "`schedule_draw_time` varchar(5) DEFAULT ''"},
			{Name: "created_by", DDL: "`created_by` integer"},
			{Name: "created_at", DDL: "`created_at` integer"},
			{Name: "updated_at", DDL: "`updated_at` integer"},
			{Name: "deleted_at", DDL: "`deleted_at` datetime"},
		}
		for _, col := range required {
			if _, ok := existing[col.Name]; ok {
				continue
			}
			if err := DB.Exec("ALTER TABLE `" + tableName + "` ADD COLUMN " + col.DDL).Error; err != nil {
				return err
			}
		}
	}
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_title` ON `lotteries`(`title`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_mode` ON `lotteries`(`mode`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_status` ON `lotteries`(`status`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_registration_start` ON `lotteries`(`registration_start`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_registration_end` ON `lotteries`(`registration_end`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_draw_time` ON `lotteries`(`draw_time`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_created_by` ON `lotteries`(`created_by`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_created_at` ON `lotteries`(`created_at`)",
		"CREATE INDEX IF NOT EXISTS `idx_lotteries_deleted_at` ON `lotteries`(`deleted_at`)",
	}
	for _, indexSQL := range indexes {
		if err := DB.Exec(indexSQL).Error; err != nil {
			return err
		}
	}
	return nil
}

func ensureSubscriptionPlanTableSQLite() error {
	if !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return nil
	}
	tableName := "subscription_plans"
	if !DB.Migrator().HasTable(tableName) {
		createSQL := `CREATE TABLE ` + "`" + tableName + "`" + ` (
` + "`id`" + ` integer,
` + "`title`" + ` varchar(128) NOT NULL,
` + "`subtitle`" + ` varchar(255) DEFAULT '',
` + "`price_amount`" + ` decimal(10,6) NOT NULL,
` + "`currency`" + ` varchar(8) NOT NULL DEFAULT 'USD',
` + "`duration_unit`" + ` varchar(16) NOT NULL DEFAULT 'month',
` + "`duration_value`" + ` integer NOT NULL DEFAULT 1,
` + "`custom_seconds`" + ` bigint NOT NULL DEFAULT 0,
` + "`enabled`" + ` numeric DEFAULT 1,
` + "`sort_order`" + ` integer DEFAULT 0,
` + "`allow_wallet_overflow`" + ` numeric DEFAULT 1,
` + "`invoice_eligible`" + ` numeric DEFAULT 0,
` + "`stripe_price_id`" + ` varchar(128) DEFAULT '',
` + "`creem_product_id`" + ` varchar(128) DEFAULT '',
` + "`waffo_pancake_product_id`" + ` varchar(128) DEFAULT '',
` + "`max_purchase_per_user`" + ` integer DEFAULT 0,
` + "`upgrade_group`" + ` varchar(64) DEFAULT '',
` + "`downgrade_group`" + ` varchar(64) DEFAULT '',
` + "`total_amount`" + ` bigint NOT NULL DEFAULT 0,
` + "`quota_reset_period`" + ` varchar(16) DEFAULT 'never',
` + "`quota_reset_custom_seconds`" + ` bigint DEFAULT 0,
` + "`created_at`" + ` bigint,
` + "`updated_at`" + ` bigint,
PRIMARY KEY (` + "`id`" + `)
)`
		if err := DB.Exec(createSQL).Error; err != nil {
			return err
		}
	}
	var cols []struct {
		Name string `gorm:"column:name"`
	}
	if err := DB.Raw("PRAGMA table_info(`" + tableName + "`)").Scan(&cols).Error; err != nil {
		return err
	}
	existing := make(map[string]struct{}, len(cols))
	for _, c := range cols {
		existing[c.Name] = struct{}{}
	}
	required := []sqliteColumnDef{
		{Name: "title", DDL: "`title` varchar(128) NOT NULL"},
		{Name: "subtitle", DDL: "`subtitle` varchar(255) DEFAULT ''"},
		{Name: "price_amount", DDL: "`price_amount` decimal(10,6) NOT NULL"},
		{Name: "currency", DDL: "`currency` varchar(8) NOT NULL DEFAULT 'USD'"},
		{Name: "duration_unit", DDL: "`duration_unit` varchar(16) NOT NULL DEFAULT 'month'"},
		{Name: "duration_value", DDL: "`duration_value` integer NOT NULL DEFAULT 1"},
		{Name: "custom_seconds", DDL: "`custom_seconds` bigint NOT NULL DEFAULT 0"},
		{Name: "enabled", DDL: "`enabled` numeric DEFAULT 1"},
		{Name: "sort_order", DDL: "`sort_order` integer DEFAULT 0"},
		{Name: "allow_wallet_overflow", DDL: "`allow_wallet_overflow` numeric DEFAULT 1"},
		{Name: "invoice_eligible", DDL: "`invoice_eligible` numeric DEFAULT 0"},
		{Name: "stripe_price_id", DDL: "`stripe_price_id` varchar(128) DEFAULT ''"},
		{Name: "creem_product_id", DDL: "`creem_product_id` varchar(128) DEFAULT ''"},
		{Name: "waffo_pancake_product_id", DDL: "`waffo_pancake_product_id` varchar(128) DEFAULT ''"},
		{Name: "max_purchase_per_user", DDL: "`max_purchase_per_user` integer DEFAULT 0"},
		{Name: "upgrade_group", DDL: "`upgrade_group` varchar(64) DEFAULT ''"},
		{Name: "downgrade_group", DDL: "`downgrade_group` varchar(64) DEFAULT ''"},
		{Name: "total_amount", DDL: "`total_amount` bigint NOT NULL DEFAULT 0"},
		{Name: "quota_reset_period", DDL: "`quota_reset_period` varchar(16) DEFAULT 'never'"},
		{Name: "quota_reset_custom_seconds", DDL: "`quota_reset_custom_seconds` bigint DEFAULT 0"},
		{Name: "created_at", DDL: "`created_at` bigint"},
		{Name: "updated_at", DDL: "`updated_at` bigint"},
	}
	for _, col := range required {
		if _, ok := existing[col.Name]; ok {
			continue
		}
		if err := DB.Exec("ALTER TABLE `" + tableName + "` ADD COLUMN " + col.DDL).Error; err != nil {
			return err
		}
	}
	return DB.Exec("CREATE INDEX IF NOT EXISTS `idx_subscription_plans_invoice_eligible` ON `" + tableName + "`(`invoice_eligible`)").Error
}

// migrateTokenModelLimitsToText migrates model_limits column from varchar(1024) to text
// This is safe to run multiple times - it checks the column type first
func migrateTokenModelLimitsToText() error {
	// SQLite uses type affinity, so TEXT and VARCHAR are effectively the same — no migration needed
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return nil
	}

	tableName := "tokens"
	columnName := "model_limits"

	if !DB.Migrator().HasTable(tableName) {
		return nil
	}

	if !DB.Migrator().HasColumn(&Token{}, columnName) {
		return nil
	}

	var alterSQL string
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		var dataType string
		if err := DB.Raw(`SELECT data_type FROM information_schema.columns
			WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?`,
			tableName, columnName).Scan(&dataType).Error; err != nil {
			common.SysLog(fmt.Sprintf("Warning: failed to query metadata for %s.%s: %v", tableName, columnName, err))
		} else if dataType == "text" {
			return nil
		}
		alterSQL = fmt.Sprintf(`ALTER TABLE %s ALTER COLUMN %s TYPE text`, tableName, columnName)
	} else if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		var columnType string
		if err := DB.Raw(`SELECT COLUMN_TYPE FROM information_schema.columns
				WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
			tableName, columnName).Scan(&columnType).Error; err != nil {
			common.SysLog(fmt.Sprintf("Warning: failed to query metadata for %s.%s: %v", tableName, columnName, err))
		} else if strings.ToLower(columnType) == "text" {
			return nil
		}
		alterSQL = fmt.Sprintf("ALTER TABLE %s MODIFY COLUMN %s text", tableName, columnName)
	} else {
		return nil
	}

	if alterSQL != "" {
		if err := DB.Exec(alterSQL).Error; err != nil {
			return fmt.Errorf("failed to migrate %s.%s to text: %w", tableName, columnName, err)
		}
		common.SysLog(fmt.Sprintf("Successfully migrated %s.%s to text", tableName, columnName))
	}
	return nil
}

// migrateSubscriptionPlanPriceAmount migrates price_amount column from float/double to decimal(10,6)
// This is safe to run multiple times - it checks the column type first
func migrateSubscriptionPlanPriceAmount() {
	// SQLite doesn't support ALTER COLUMN, and its type affinity handles this automatically
	// Skip early to avoid GORM parsing the existing table DDL which may cause issues
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		return
	}

	tableName := "subscription_plans"
	columnName := "price_amount"

	// Check if table exists first
	if !DB.Migrator().HasTable(tableName) {
		return
	}

	// Check if column exists
	if !DB.Migrator().HasColumn(&SubscriptionPlan{}, columnName) {
		return
	}

	var alterSQL string
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		// PostgreSQL: Check if already decimal/numeric
		var dataType string
		if err := DB.Raw(`SELECT data_type FROM information_schema.columns
			WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?`,
			tableName, columnName).Scan(&dataType).Error; err != nil {
			common.SysLog(fmt.Sprintf("Warning: failed to query metadata for %s.%s: %v", tableName, columnName, err))
		} else if dataType == "numeric" {
			return // Already decimal/numeric
		}
		alterSQL = fmt.Sprintf(`ALTER TABLE %s ALTER COLUMN %s TYPE decimal(10,6) USING %s::decimal(10,6)`,
			tableName, columnName, columnName)
	} else if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		// MySQL: Check if already decimal
		var columnType string
		if err := DB.Raw(`SELECT COLUMN_TYPE FROM information_schema.columns
				WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
			tableName, columnName).Scan(&columnType).Error; err != nil {
			common.SysLog(fmt.Sprintf("Warning: failed to query metadata for %s.%s: %v", tableName, columnName, err))
		} else if strings.HasPrefix(strings.ToLower(columnType), "decimal") {
			return // Already decimal
		}
		alterSQL = fmt.Sprintf("ALTER TABLE %s MODIFY COLUMN %s decimal(10,6) NOT NULL DEFAULT 0",
			tableName, columnName)
	} else {
		return
	}

	if alterSQL != "" {
		if err := DB.Exec(alterSQL).Error; err != nil {
			common.SysLog(fmt.Sprintf("Warning: failed to migrate %s.%s to decimal: %v", tableName, columnName, err))
		} else {
			common.SysLog(fmt.Sprintf("Successfully migrated %s.%s to decimal(10,6)", tableName, columnName))
		}
	}
}

func closeDB(db *gorm.DB) error {
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	err = sqlDB.Close()
	return err
}

func CloseDB() error {
	replicaErr := closeSQLReadReplica()
	if LOG_DB != DB {
		return errors.Join(replicaErr, closeDB(LOG_DB), closeDB(DB))
	}
	return errors.Join(replicaErr, closeDB(DB))
}

// checkMySQLChineseSupport ensures the MySQL connection and current schema
// default charset/collation can store Chinese characters. It allows common
// Chinese-capable charsets (utf8mb4, utf8, gbk, big5, gb18030) and panics otherwise.
func checkMySQLChineseSupport(db *gorm.DB) error {
	// 仅检测：当前库默认字符集/排序规则 + 各表的排序规则（隐含字符集）

	// Read current schema defaults
	var schemaCharset, schemaCollation string
	err := db.Raw("SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()").Row().Scan(&schemaCharset, &schemaCollation)
	if err != nil {
		return fmt.Errorf("读取当前库默认字符集/排序规则失败 / Failed to read schema default charset/collation: %v", err)
	}

	toLower := func(s string) string { return strings.ToLower(s) }
	// Allowed charsets that can store Chinese text
	allowedCharsets := map[string]string{
		"utf8mb4": "utf8mb4_",
		"utf8":    "utf8_",
		"gbk":     "gbk_",
		"big5":    "big5_",
		"gb18030": "gb18030_",
	}
	isChineseCapable := func(cs, cl string) bool {
		csLower := toLower(cs)
		clLower := toLower(cl)
		if prefix, ok := allowedCharsets[csLower]; ok {
			if clLower == "" {
				return true
			}
			return strings.HasPrefix(clLower, prefix)
		}
		// 如果仅提供了排序规则，尝试按排序规则前缀判断
		for _, prefix := range allowedCharsets {
			if strings.HasPrefix(clLower, prefix) {
				return true
			}
		}
		return false
	}

	// 1) 当前库默认值必须支持中文
	if !isChineseCapable(schemaCharset, schemaCollation) {
		return fmt.Errorf("当前库默认字符集/排序规则不支持中文：schema(%s/%s)。请将库设置为 utf8mb4/utf8/gbk/big5/gb18030 / Schema default charset/collation is not Chinese-capable: schema(%s/%s). Please set to utf8mb4/utf8/gbk/big5/gb18030",
			schemaCharset, schemaCollation, schemaCharset, schemaCollation)
	}

	// 2) 所有物理表的排序规则（隐含字符集）必须支持中文
	type tableInfo struct {
		Name      string
		Collation *string
	}
	var tables []tableInfo
	if err := db.Raw("SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'").Scan(&tables).Error; err != nil {
		return fmt.Errorf("读取表排序规则失败 / Failed to read table collations: %v", err)
	}

	var badTables []string
	for _, t := range tables {
		// NULL 或空表示继承库默认设置，已在上面校验库默认，视为通过
		if t.Collation == nil || *t.Collation == "" {
			continue
		}
		cl := *t.Collation
		// 仅凭排序规则判断是否中文可用
		ok := false
		lower := strings.ToLower(cl)
		for _, prefix := range allowedCharsets {
			if strings.HasPrefix(lower, prefix) {
				ok = true
				break
			}
		}
		if !ok {
			badTables = append(badTables, fmt.Sprintf("%s(%s)", t.Name, cl))
		}
	}

	if len(badTables) > 0 {
		// 限制输出数量以避免日志过长
		maxShow := 20
		shown := badTables
		if len(shown) > maxShow {
			shown = shown[:maxShow]
		}
		return fmt.Errorf(
			"存在不支持中文的表，请修复其排序规则/字符集。示例（最多展示 %d 项）：%v / Found tables not Chinese-capable. Please fix their collation/charset. Examples (showing up to %d): %v",
			maxShow, shown, maxShow, shown,
		)
	}
	return nil
}

var (
	lastPingTime time.Time
	pingMutex    sync.Mutex
)

func PingDB() error {
	pingMutex.Lock()
	defer pingMutex.Unlock()

	if time.Since(lastPingTime) < time.Second*10 {
		return nil
	}

	sqlDB, err := DB.DB()
	if err != nil {
		log.Printf("Error getting sql.DB from GORM: %v", err)
		return err
	}

	err = sqlDB.Ping()
	if err != nil {
		log.Printf("Error pinging DB: %v", err)
		return err
	}

	lastPingTime = time.Now()
	common.SysLog("Database pinged successfully")
	return nil
}
