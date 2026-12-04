package model

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

const (
	sqlReplicaHealthInterval = 10 * time.Second
	sqlReplicaConnectTimeout = 2 * time.Second
	sqlReplicaIdentityQuery  = "SELECT system_identifier::text, pg_catalog.current_schemas(false)::text FROM pg_catalog.pg_control_system()"
	// A disconnected standby can remain in recovery and accept SELECTs. The
	// WAL receiver view is available since PostgreSQL 9.6. Ordinary roles see
	// its PID but not status/heartbeat; in that case require a bounded server
	// receive timeout (<= 2 minutes). If visible, verify streaming and a recent
	// heartbeat directly. No extra statistics privileges are required.
	sqlReplicaStandbyQuery = `SELECT pg_catalog.pg_is_in_recovery(), system_identifier::text, pg_catalog.current_schemas(false)::text, EXISTS (
		SELECT 1 FROM pg_catalog.pg_stat_wal_receiver
		WHERE pid IS NOT NULL AND (
			(status = 'streaming' AND last_msg_receipt_time >= pg_catalog.clock_timestamp() - interval '2 minutes')
			OR (status IS NULL AND COALESCE((SELECT setting FROM pg_catalog.pg_settings WHERE name = 'wal_receiver_timeout' AND unit = 'ms')::bigint BETWEEN 1 AND 120000, false))
		)
	) FROM pg_catalog.pg_control_system()`
)

type sqlReplicaIdentity struct {
	clusterID  string
	schemaPath string
}

type sqlReadReplicaPool struct {
	primary     *gorm.DB
	db          *gorm.DB
	timeout     time.Duration
	ready       atomic.Bool
	identity    atomic.Pointer[sqlReplicaIdentity]
	cancel      context.CancelFunc
	done        chan struct{}
	mu          sync.Mutex // Protect readiness transitions, never hold during network I/O.
	failedReads uint64
	checked     bool
}

var sqlReadReplica atomic.Pointer[sqlReadReplicaPool]

// InitSQLReadReplica creates an optional PostgreSQL connection pool after the
// primary and log databases have been initialized. No migration or write path
// uses this pool, and an unreachable replica does not prevent service startup.
func InitSQLReadReplica() error {
	if !common.GetEnvOrDefaultBool("SQL_READ_REPLICA_ENABLED", false) {
		return nil
	}
	if DB == nil || !common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		return errors.New("SQL read replica requires a PostgreSQL primary")
	}
	dsn := strings.TrimSpace(os.Getenv("SQL_READ_REPLICA_DSN"))
	if !strings.HasPrefix(dsn, "postgres://") && !strings.HasPrefix(dsn, "postgresql://") {
		return errors.New("SQL_READ_REPLICA_DSN must be a PostgreSQL URL")
	}
	if err := validateRemoteDatabaseTLS(dsn, true, common.GetEnvOrDefaultBool("ALLOW_INSECURE_REMOTE_DATABASE", false)); err != nil {
		return errors.New("SQL read replica TLS configuration is invalid")
	}
	primaryConfig, primaryErr := pgx.ParseConfig(os.Getenv("SQL_DSN"))
	config, err := pgx.ParseConfig(dsn)
	if primaryErr != nil || err != nil || config.Database == "" || config.Database != primaryConfig.Database {
		// A physical standby contains the same database name as its primary.
		// Never log config/parse errors: connection URLs can contain credentials.
		return errors.New("SQL read replica configuration must reference the same PostgreSQL database name as SQL_DSN")
	}

	timeoutMs := common.GetEnvOrDefault("SQL_READ_REPLICA_TIMEOUT_MS", 5000)
	if timeoutMs < 100 || timeoutMs > 30000 {
		common.SysError("SQL_READ_REPLICA_TIMEOUT_MS is out of range (100-30000); using 5000")
		timeoutMs = 5000
	}
	timeout := time.Duration(timeoutMs) * time.Millisecond
	maxOpen := common.GetEnvOrDefault("SQL_READ_REPLICA_MAX_OPEN_CONNS", 20)
	if maxOpen <= 0 {
		maxOpen = 20
	}
	maxIdle := common.GetEnvOrDefault("SQL_READ_REPLICA_MAX_IDLE_CONNS", 5)
	if maxIdle < 0 {
		maxIdle = 5
	}

	// Validate each new physical connection, not only the first connection to
	// an endpoint. Keep the session read-only even if the server is promoted.
	replica := &sqlReadReplicaPool{primary: DB, timeout: timeout, done: make(chan struct{})}
	config.ValidateConnect = replica.validateConnection
	if config.ConnectTimeout <= 0 || config.ConnectTimeout > sqlReplicaConnectTimeout {
		config.ConnectTimeout = sqlReplicaConnectTimeout
	}
	config.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	config.RuntimeParams["default_transaction_read_only"] = "on"
	config.RuntimeParams["statement_timeout"] = strconv.Itoa(timeoutMs)
	sqlDB := stdlib.OpenDB(*config)
	sqlDB.SetMaxOpenConns(maxOpen)
	sqlDB.SetMaxIdleConns(min(maxIdle, maxOpen))
	sqlDB.SetConnMaxLifetime(time.Duration(common.GetEnvOrDefault("SQL_MAX_LIFETIME", 60)) * time.Second)
	gormConfig := newGormConfig(false, os.Stdout)
	gormConfig.DisableAutomaticPing = true // Probe asynchronously below, with a deadline.
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: sqlDB, PreferSimpleProtocol: true}), gormConfig)
	if err != nil {
		_ = sqlDB.Close()
		return errors.New("failed to initialize SQL read replica pool")
	}
	ctx, cancel := context.WithCancel(context.Background())
	replica.db, replica.cancel = db, cancel
	if !sqlReadReplica.CompareAndSwap(nil, replica) {
		cancel()
		_ = sqlDB.Close()
		return errors.New("SQL read replica pool is already initialized")
	}
	go replica.monitor(ctx)
	return nil
}

// Validate the physical cluster, database search path, and recovery role on
// every new connection. A wrong standby must never return another deployment's
// user data merely because it happens to expose the same database name.
func (replica *sqlReadReplicaPool) validateConnection(ctx context.Context, conn *pgconn.PgConn) error {
	identity := replica.identity.Load()
	if identity == nil {
		return errors.New("primary database identity is not available")
	}
	result, err := conn.Exec(ctx, sqlReplicaStandbyQuery).ReadAll()
	if err != nil {
		return errors.New("cannot verify SQL read replica identity")
	}
	if len(result) != 1 || len(result[0].Rows) != 1 || len(result[0].Rows[0]) != 4 {
		return errors.New("unexpected SQL read replica identity response")
	}
	row := result[0].Rows[0]
	if string(row[0]) != "t" || string(row[1]) != identity.clusterID || string(row[2]) != identity.schemaPath || string(row[3]) != "t" {
		return errors.New("SQL read replica is not an active streaming standby of the configured primary database")
	}
	return nil
}

func (replica *sqlReadReplicaPool) monitor(ctx context.Context) {
	defer close(replica.done)
	replica.probeContext(ctx)
	ticker := time.NewTicker(sqlReplicaHealthInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			replica.probeContext(ctx)
		}
	}
}

func (replica *sqlReadReplicaPool) probeContext(parent context.Context) {
	replica.mu.Lock()
	failedReads := replica.failedReads
	replica.mu.Unlock()
	ctx, cancel := context.WithTimeout(parent, sqlReplicaConnectTimeout)
	defer cancel()
	// pg_control_system() is available in PostgreSQL 9.6 and newer. The primary
	// identity does not change during physical replication; read it once to
	// avoid putting periodic probe load on the writer. Fail closed if the
	// account cannot execute the function, rather than trusting an arbitrary
	// standby with the same database name.
	identity := replica.identity.Load()
	if identity == nil {
		var value sqlReplicaIdentity
		err := replica.primary.WithContext(ctx).Session(&gorm.Session{Logger: logger.Default.LogMode(logger.Silent)}).Raw(sqlReplicaIdentityQuery).Row().Scan(&value.clusterID, &value.schemaPath)
		if err == nil && value.clusterID != "" {
			replica.identity.CompareAndSwap(nil, &value)
			identity = replica.identity.Load()
		}
	}
	var healthy bool
	if identity != nil {
		// Check pooled connections too, in case a standby has been promoted.
		var standby, activeStream bool
		var actual sqlReplicaIdentity
		err := replica.db.WithContext(ctx).Session(&gorm.Session{Logger: logger.Default.LogMode(logger.Silent)}).Raw(sqlReplicaStandbyQuery).Row().Scan(&standby, &actual.clusterID, &actual.schemaPath, &activeStream)
		healthy = err == nil && standby && activeStream && actual == *identity
	}
	replica.mu.Lock()
	defer replica.mu.Unlock()
	if replica.failedReads != failedReads && healthy {
		return // A read failed while this probe was in flight. Wait for the next probe.
	}
	if replica.ready.Swap(healthy) != healthy || !replica.checked {
		replica.checked = true
		if healthy {
			common.SysLog("SQL read replica is available for presentation queries")
		} else {
			common.SysError("SQL read replica unavailable or identity/streaming verification failed; using primary database (check connection, WAL receiver and pg_control_system permissions)")
		}
	}
}

func (replica *sqlReadReplicaPool) markUnavailable() {
	replica.mu.Lock()
	defer replica.mu.Unlock()
	replica.failedReads++
	if replica.ready.Swap(false) {
		common.SysError("SQL read replica query failed; using primary database until the next health probe")
	}
}

// readFromReplica is intentionally model-private and opt-in per presentation
// query. The callback must be read-only, return an attempt-local result, and
// must never update a cache, perform billing, or supply a read-before-write
// value. On failure replay only that read on its original primary handle.
// A distinct LOG_SQL_DSN is never routed to the main database's replica.
func readFromReplica[T any](primary *gorm.DB, query func(*gorm.DB) (T, error)) (T, error) {
	return readFromReplicaContext(nil, primary, query)
}

func readFromReplicaContext[T any](ctx context.Context, primary *gorm.DB, query func(*gorm.DB) (T, error)) (T, error) {
	primaryQuery := primary
	if ctx == nil {
		ctx = context.Background()
	} else {
		primaryQuery = primary.WithContext(ctx)
	}
	if err := ctx.Err(); err != nil {
		var zero T
		return zero, err
	}
	replica := sqlReadReplica.Load()
	if replica == nil || primary != replica.primary || !replica.ready.Load() {
		return query(primaryQuery)
	}
	readCtx, cancel := context.WithTimeout(ctx, replica.timeout)
	result, err := query(replica.db.WithContext(readCtx))
	cancel()
	if err == nil {
		return result, nil
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		// Browser/request cancellation is not a replica failure. Never start a
		// second query on the writer after the caller has already left.
		var zero T
		return zero, ctxErr
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "25006" {
		// Never retry an accidental write/locking statement on the writable DB.
		var zero T
		return zero, err
	}
	replica.markUnavailable()
	return query(primaryQuery)
}

func closeSQLReadReplica() error {
	replica := sqlReadReplica.Swap(nil)
	if replica == nil {
		return nil
	}
	replica.cancel()
	<-replica.done
	return closeDB(replica.db)
}
