package model

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func useSQLReadReplicaTestPrimary(t *testing.T, db *gorm.DB, dialect common.DatabaseType) {
	t.Helper()
	previousDB, previousLogDB := DB, LOG_DB
	previousType := common.MainDatabaseType()
	require.Nil(t, sqlReadReplica.Load())
	DB, LOG_DB = db, db
	common.SetMainDatabaseType(dialect)
	t.Cleanup(func() {
		assert.NoError(t, closeSQLReadReplica())
		DB, LOG_DB = previousDB, previousLogDB
		common.SetMainDatabaseType(previousType)
	})
}

// Keep the existing primary query behavior for SQLite, MySQL and PostgreSQL
// when the new feature is disabled, even if an unused replica DSN is present.
func TestSQLReadReplicaFallbackDialects(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, dialect, false)
			useSQLReadReplicaTestPrimary(t, db, common.DatabaseType(dialect))
			t.Setenv("SQL_READ_REPLICA_ENABLED", "false")
			t.Setenv("SQL_READ_REPLICA_DSN", "invalid dormant config")
			require.NoError(t, InitSQLReadReplica())
			result, err := readFromReplica(DB, func(source *gorm.DB) (int, error) {
				var value int
				err := source.Raw("SELECT 1").Scan(&value).Error
				return value, err
			})
			require.NoError(t, err)
			assert.Equal(t, 1, result)
			assert.Nil(t, sqlReadReplica.Load())

			t.Setenv("SQL_READ_REPLICA_ENABLED", "true")
			require.Error(t, InitSQLReadReplica())
			assert.Nil(t, sqlReadReplica.Load())
		})
	}
}

// TEST_POSTGRES_REPLICA_DSN must point at a real, physical hot standby of the
// dedicated TEST_POSTGRES_DSN database. No data-writing statement is expected
// to succeed on the replica; even a misconfigured writable endpoint is rejected.
func TestSQLReadReplicaPostgres(t *testing.T) {
	primaryDSN := os.Getenv("TEST_POSTGRES_DSN")
	standbyDSN := os.Getenv("TEST_POSTGRES_REPLICA_DSN")
	if primaryDSN == "" || standbyDSN == "" {
		t.Skip("TEST_POSTGRES_DSN and TEST_POSTGRES_REPLICA_DSN must be configured")
	}
	db, _ := openWorkspaceActivityTestDatabase(t, "postgres", false)
	useSQLReadReplicaTestPrimary(t, db, common.DatabaseTypePostgreSQL)
	t.Setenv("SQL_DSN", primaryDSN)
	t.Setenv("SQL_READ_REPLICA_ENABLED", "true")
	t.Setenv("ALLOW_INSECURE_REMOTE_DATABASE", "true")
	queryRole := func(source *gorm.DB) (bool, error) {
		var standby bool
		err := source.Raw("SELECT pg_is_in_recovery()").Scan(&standby).Error
		return standby, err
	}
	isStandby, err := queryRole(DB)
	require.NoError(t, err)
	require.False(t, isStandby, "test primary must be writable")

	t.Run("standby reads and fallback", func(t *testing.T) {
		t.Setenv("SQL_READ_REPLICA_DSN", standbyDSN)
		require.NoError(t, InitSQLReadReplica())
		t.Cleanup(func() { assert.NoError(t, closeSQLReadReplica()) })
		replica := sqlReadReplica.Load()
		require.NotNil(t, replica)
		replica.cancel()
		<-replica.done // Exercise health transitions deterministically below.
		replica.probeContext(context.Background())
		require.True(t, replica.ready.Load())
		isStandby, err := readFromReplica(DB, queryRole)
		require.NoError(t, err)
		assert.True(t, isStandby)

		t.Run("ordinary role can verify streaming", func(t *testing.T) {
			var superuser bool
			require.NoError(t, replica.db.Raw("SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user").Row().Scan(&superuser))
			if !superuser {
				t.Skip("test login cannot switch to the predefined non-superuser role")
			}
			// The predefined role has no replication statistics privilege. SET
			// LOCAL affects only this read-only transaction; no fixture roles or
			// permissions are created or changed.
			require.NoError(t, replica.db.Transaction(func(tx *gorm.DB) error {
				if err := tx.Exec("SET LOCAL ROLE pg_signal_backend").Error; err != nil {
					return err
				}
				var status sql.NullString
				if err := tx.Raw("SELECT status FROM pg_catalog.pg_stat_wal_receiver").Row().Scan(&status); err != nil {
					return err
				}
				assert.False(t, status.Valid, "receiver statistics should be masked for an ordinary role")
				var standby, active bool
				var identity sqlReplicaIdentity
				if err := tx.Raw(sqlReplicaStandbyQuery).Row().Scan(&standby, &identity.clusterID, &identity.schemaPath, &active); err != nil {
					return err
				}
				assert.True(t, standby)
				assert.True(t, active, "active receiver with bounded timeout can be verified without privileged statistics")
				return nil
			}, &sql.TxOptions{ReadOnly: true}))
		})

		// A separate database handle never uses the main DB replica.
		isStandby, err = readFromReplica(DB.Session(&gorm.Session{}), queryRole)
		require.NoError(t, err)
		assert.False(t, isStandby)

		// Ensure an accidentally attempted write cannot be replayed on the primary.
		_, err = readFromReplica(DB, func(source *gorm.DB) (bool, error) {
			return false, source.Exec("CREATE TABLE sql_read_replica_write_guard_fixture (value integer)").Error
		})
		var pgErr *pgconn.PgError
		require.ErrorAs(t, err, &pgErr)
		assert.Equal(t, "25006", pgErr.Code)
		assert.False(t, DB.Migrator().HasTable("sql_read_replica_write_guard_fixture"))

		// Simulate a failed read after obtaining a replica result. The partial
		// value must not escape and the next operation must use the primary.
		result, err := readFromReplica(DB, func(source *gorm.DB) (string, error) {
			isStandby, err := queryRole(source)
			if err != nil {
				return "", err
			}
			if isStandby {
				return "partial replica response", errors.New("read interrupted")
			}
			return "primary response", nil
		})
		require.NoError(t, err)
		assert.Equal(t, "primary response", result)
		isStandby, err = readFromReplica(DB, queryRole)
		require.NoError(t, err)
		assert.False(t, isStandby)
		replica.probeContext(context.Background())
		isStandby, err = readFromReplica(DB, queryRole)
		require.NoError(t, err)
		assert.True(t, isStandby)

		// Cancelling the caller must not trigger a fallback writer query or
		// mark the replica unavailable for unaffected requests.
		ctx, cancel := context.WithCancel(context.Background())
		attempts := 0
		_, err = readFromReplicaContext(ctx, DB, func(source *gorm.DB) (bool, error) {
			attempts++
			cancel()
			return queryRole(source)
		})
		require.ErrorIs(t, err, context.Canceled)
		assert.Equal(t, 1, attempts)
		assert.True(t, replica.ready.Load())
	})

	t.Run("unrelated standby rejected", func(t *testing.T) {
		otherDSN := os.Getenv("TEST_POSTGRES_OTHER_REPLICA_DSN")
		if otherDSN == "" {
			t.Skip("TEST_POSTGRES_OTHER_REPLICA_DSN is not configured")
		}
		t.Setenv("SQL_READ_REPLICA_DSN", otherDSN)
		require.NoError(t, InitSQLReadReplica())
		t.Cleanup(func() { assert.NoError(t, closeSQLReadReplica()) })
		replica := sqlReadReplica.Load()
		replica.cancel()
		<-replica.done
		replica.probeContext(context.Background())
		assert.False(t, replica.ready.Load())
		isStandby, err := readFromReplica(DB, queryRole)
		require.NoError(t, err)
		assert.False(t, isStandby)
	})

	t.Run("writable endpoint rejected", func(t *testing.T) {
		t.Setenv("SQL_READ_REPLICA_DSN", primaryDSN)
		require.NoError(t, InitSQLReadReplica())
		t.Cleanup(func() { assert.NoError(t, closeSQLReadReplica()) })
		replica := sqlReadReplica.Load()
		replica.probeContext(context.Background())
		assert.False(t, replica.ready.Load())
		isStandby, err := readFromReplica(DB, queryRole)
		require.NoError(t, err)
		assert.False(t, isStandby)
	})
}
