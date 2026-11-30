package model

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type queryAuditReadCounter struct {
	logger.Interface
	queries int
}

func (counter *queryAuditReadCounter) Trace(ctx context.Context, begin time.Time, statement func() (string, int64), err error) {
	counter.queries++
	counter.Interface.Trace(ctx, begin, statement, err)
}

func openQueryAuditTestDatabase(t *testing.T, engine string, logDatabase bool) (*gorm.DB, *queryAuditReadCounter) {
	t.Helper()
	var dialector gorm.Dialector
	environment := "TEST_MYSQL_DSN"
	if engine == "postgres" {
		environment = "TEST_POSTGRES_DSN"
	}
	if logDatabase {
		environment += "_LOG"
	}
	switch engine {
	case "mysql", "postgres":
		dsn := os.Getenv(environment)
		if dsn == "" {
			t.Skip(environment + " is not configured; this database verification was not run")
		}
		if engine == "mysql" {
			dialector = mysql.Open(dsn)
		} else {
			dialector = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
		}
	default:
		dialector = sqlite.Open(filepath.Join(t.TempDir(), "query-audit.db"))
	}
	counter := &queryAuditReadCounter{Interface: logger.Default.LogMode(logger.Silent)}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: counter})
	require.NoError(t, err)
	connection, err := db.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	t.Cleanup(func() { assert.NoError(t, connection.Close()) })
	versionQuery := "SELECT version()"
	if engine == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("Database %s, separate log database=%t: %s", engine, logDatabase, version)
	return db, counter
}
