package model

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func seedDashboardReplicaData(t *testing.T, engine string) *gorm.DB {
	t.Helper()
	db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
	tables := []any{&QuotaData{}, &Log{}, &Token{}}
	for _, table := range tables {
		require.False(t, db.Migrator().HasTable(table), "requires an isolated database")
	}
	require.NoError(t, db.AutoMigrate(tables...))
	t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(tables...)) })
	oldDB, oldLogDB := DB, LOG_DB
	oldMainType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMainType, oldLogType)
		initCol()
	})
	require.NoError(t, db.Create(&Token{Id: 701, UserId: 71, Name: "research", Key: "test-only-replica-token"}).Error)
	require.NoError(t, db.Create(&[]QuotaData{
		{UserID: 71, Username: "alice", ModelName: "model-a", UseGroup: "research", TokenID: 701, CreatedAt: 3600, Quota: 100, TokenUsed: 40, Count: 1},
		{UserID: 72, Username: "bob", ModelName: "model-a", UseGroup: "research", CreatedAt: 3600, Quota: 200, TokenUsed: 80, Count: 2},
		{UserID: 71, Username: "alice", ModelName: "out-of-range", UseGroup: "research", CreatedAt: 7200, Quota: 999, TokenUsed: 999, Count: 9},
	}).Error)
	require.NoError(t, db.Create(&[]Log{
		{Group: "research", Type: LogTypeError, CreatedAt: 3610, RequestId: "retry"},
		{Group: "research", Type: LogTypeConsume, CreatedAt: 3620, RequestId: "retry"},
		{Group: "other", Type: LogTypeError, CreatedAt: 3630, RequestId: "excluded-group"},
	}).Error)
	return db
}

func assertDashboardReplicaData(t *testing.T, aliceQuota, aliceTokens, aliceCount int, tokenName string, groupFailures int64) {
	t.Helper()
	userRows, err := GetQuotaDataByUserId(71, 3600, 3600)
	require.NoError(t, err)
	require.Len(t, userRows, 1)
	assert.Equal(t, 71, userRows[0].UserID)
	assert.Equal(t, aliceQuota, userRows[0].Quota)
	assert.Equal(t, aliceTokens, userRows[0].TokenUsed)
	assert.Equal(t, aliceCount, userRows[0].Count)

	filteredRows, err := GetAllQuotaDates(3600, 3600, "alice")
	require.NoError(t, err)
	require.Equal(t, userRows, filteredRows)
	groupedRows, err := GetQuotaDataGroupByUser(3600, 3600)
	require.NoError(t, err)
	require.Len(t, groupedRows, 2)
	for _, row := range groupedRows {
		switch row.Username {
		case "alice":
			assert.Equal(t, aliceQuota, row.Quota)
		case "bob":
			assert.Equal(t, 200, row.Quota)
		default:
			t.Fatalf("unexpected username: %q", row.Username)
		}
	}
	allRows, err := GetAllQuotaDates(3600, 3600, "")
	require.NoError(t, err)
	require.Len(t, allRows, 1)
	assert.Equal(t, aliceQuota+200, allRows[0].Quota)

	flowRows, err := GetFlowQuotaData(3600, 3600, "bob", 71, common.RoleCommonUser)
	require.NoError(t, err)
	require.Len(t, flowRows, 1)
	assert.Equal(t, FlowQuotaData{TokenID: 701, TokenName: tokenName, UseGroup: "research", ModelName: "model-a", TokenUsed: aliceTokens, Count: aliceCount, Quota: aliceQuota}, *flowRows[0])
	adminRows, err := GetFlowQuotaData(3600, 3600, "alice", 0, common.RoleAdminUser)
	require.NoError(t, err)
	require.Len(t, adminRows, 1)
	assert.Equal(t, FlowQuotaData{UserID: 71, Username: "alice", UseGroup: "research", ModelName: "model-a", TokenUsed: aliceTokens, Count: aliceCount, Quota: aliceQuota}, *adminRows[0])
	rootRows, err := GetFlowQuotaData(3600, 3600, "alice", 0, common.RoleRootUser)
	require.NoError(t, err)
	// Root flow retains node dimensions. A later flush may add a distinct node.
	var rootQuota int
	for _, row := range rootRows {
		assert.Equal(t, 71, row.UserID)
		assert.Equal(t, tokenName, row.TokenName)
		rootQuota += row.Quota
	}
	assert.Equal(t, aliceQuota, rootQuota)

	totals, err := GetRankingQuotaTotals(3600, 3600)
	require.NoError(t, err)
	assert.Equal(t, []RankingQuotaTotal{{ModelName: "model-a", TotalTokens: int64(aliceTokens + 80)}}, totals)
	buckets, err := GetRankingQuotaBuckets(3600, 3600, 3600)
	require.NoError(t, err)
	assert.Equal(t, []RankingQuotaBucket{{ModelName: "model-a", Bucket: 3600, Tokens: int64(aliceTokens + 80)}}, buckets)

	timelines, err := GetGroupStatusTimelines([]string{"research"}, 3600, 3900, 300)
	require.NoError(t, err)
	require.Len(t, timelines, 1)
	require.Len(t, timelines[0].Buckets, 1)
	assert.Equal(t, int64(1)+groupFailures, timelines[0].Buckets[0].Total)
	assert.Equal(t, int64(1), timelines[0].Buckets[0].Success)
}

func TestDashboardReadReplicaDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			seedDashboardReplicaData(t, engine)
			assertDashboardReplicaData(t, 100, 40, 1, "research", 0)
		})
	}
}

func TestDashboardReadReplicaPostgreSQL(t *testing.T) {
	primaryDSN, standbyDSN := os.Getenv("TEST_POSTGRES_DSN"), os.Getenv("TEST_POSTGRES_REPLICA_DSN")
	if primaryDSN == "" || standbyDSN == "" {
		t.Skip("requires isolated PostgreSQL primary and physical standby")
	}
	primary := seedDashboardReplicaData(t, "postgres")
	standby, err := gorm.Open(postgres.Open(standbyDSN), &gorm.Config{})
	require.NoError(t, err)
	standbySQL, err := standby.DB()
	require.NoError(t, err)
	t.Cleanup(func() { assert.NoError(t, standbySQL.Close()) })
	var inRecovery bool
	require.NoError(t, standby.Raw("SELECT pg_is_in_recovery()").Scan(&inRecovery).Error)
	require.True(t, inRecovery, "requires an isolated physical standby, never a production primary")
	require.Eventually(t, func() bool {
		var quotaCount, logCount int64
		return standby.Model(&QuotaData{}).Count(&quotaCount).Error == nil && quotaCount == 3 &&
			standby.Model(&Log{}).Count(&logCount).Error == nil && logCount == 3
	}, 20*time.Second, 100*time.Millisecond)

	t.Setenv("SQL_DSN", primaryDSN)
	t.Setenv("SQL_READ_REPLICA_ENABLED", "true")
	t.Setenv("SQL_READ_REPLICA_DSN", standbyDSN)
	require.NoError(t, InitSQLReadReplica())
	t.Cleanup(func() { assert.NoError(t, closeSQLReadReplica()) })
	replica := sqlReadReplica.Load()
	require.NotNil(t, replica)
	require.Eventually(t, replica.ready.Load, 5*time.Second, 100*time.Millisecond)

	// Pause WAL replay on the isolated fixture: replica results are now
	// deterministically stale even if both servers are colocated.
	var serverVersion int
	require.NoError(t, standby.Raw("SHOW server_version_num").Scan(&serverVersion).Error)
	pauseSQL, resumeSQL, pausedSQL := "SELECT pg_wal_replay_pause()", "SELECT pg_wal_replay_resume()", "SELECT pg_is_wal_replay_paused()"
	if serverVersion < 100000 {
		pauseSQL, resumeSQL, pausedSQL = "SELECT pg_xlog_replay_pause()", "SELECT pg_xlog_replay_resume()", "SELECT pg_is_xlog_replay_paused()"
	} else if serverVersion >= 140000 {
		pausedSQL = "SELECT pg_get_wal_replay_pause_state() = 'paused'"
	}
	require.NoError(t, standby.Exec(pauseSQL).Error)
	t.Cleanup(func() { assert.NoError(t, standby.Exec(resumeSQL).Error) })
	require.Eventually(t, func() bool {
		var paused bool
		return standby.Raw(pausedSQL).Scan(&paused).Error == nil && paused
	}, 5*time.Second, 100*time.Millisecond)

	// Both flushes must make their existence checks on the primary. If the
	// second lookup hit the lagging replica, it would insert a duplicate row.
	oldCache := CacheQuotaData
	CacheQuotaData = make(map[string]*QuotaData)
	t.Cleanup(func() { CacheQuotaData = oldCache })
	params := QuotaDataLogParams{UserID: 71, Username: "alice", ModelName: "model-a", UseGroup: "research", TokenID: 701, NodeName: "new-node", CreatedAt: 3600, Quota: 30, TokenUsed: 20}
	for i := 0; i < 2; i++ {
		LogQuotaData(params)
		SaveQuotaDataCache()
	}
	var persisted []QuotaData
	require.NoError(t, primary.Where("node_name = ?", "new-node").Find(&persisted).Error)
	require.Len(t, persisted, 1)
	assert.Equal(t, 60, persisted[0].Quota)
	assert.Equal(t, 2, persisted[0].Count)
	assert.Equal(t, 40, persisted[0].TokenUsed)
	require.NoError(t, primary.Delete(&Token{Id: 701}).Error)
	require.NoError(t, primary.Create(&Log{UserId: 71, Group: "research", Type: LogTypeError, CreatedAt: 3640, RequestId: "new-error"}).Error)

	// Dashboard aggregation may lag, but current token metadata must not.
	assertDashboardReplicaData(t, 100, 40, 1, "", 0)

	// Wynn's historical console chart is eligible too, whereas its recent
	// request preview must show the just-recorded primary log.
	oldDataExport := common.DataExportEnabled
	common.DataExportEnabled = true
	t.Cleanup(func() { common.DataExportEnabled = oldDataExport })
	options := WorkspaceActivityOptions{Logs: true, Usage: true, Now: 3640, StartTimestamp: 3600, EndTimestamp: 3600}
	activity, err := GetUserWorkspaceActivity(context.Background(), 71, options)
	require.NoError(t, err)
	require.NotNil(t, activity.Usage)
	require.NotNil(t, activity.Usage.WorkspaceActivityUsageData)
	assert.EqualValues(t, 100, activity.Usage.Quota)
	require.NotNil(t, activity.Logs)
	require.Len(t, activity.Logs.Items, 1)
	assert.Equal(t, "new-error", activity.Logs.Items[0].RequestId)

	// A separately configured log database is deliberately not eligible for
	// the main database's replica, even when it is PostgreSQL too.
	LOG_DB = primary.Session(&gorm.Session{})
	assertDashboardReplicaData(t, 100, 40, 1, "", 1)
	LOG_DB = primary

	// Losing the replica pool must recover the fresh primary result without
	// merging the failed attempt's data into the response.
	replicaSQL, err := replica.db.DB()
	require.NoError(t, err)
	require.NoError(t, replicaSQL.Close())
	assertDashboardReplicaData(t, 160, 80, 3, "", 1)
}
