package model

import (
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestGetGroupStatusTimelinesBucketsSuccessErrorsAndEmptyAsHealthy(t *testing.T) {
	truncateTables(t)

	logs := []*Log{
		{Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
		{Group: "default", Type: LogTypeError, CreatedAt: 1010},
		{Group: "default", Type: LogTypeConsume, CreatedAt: 1300},
		{Group: "vip", Type: LogTypeError, CreatedAt: 1600},
		{Group: "default", Type: LogTypeManage, CreatedAt: 1000},
		{Group: "other", Type: LogTypeConsume, CreatedAt: 1000},
	}
	for _, log := range logs {
		require.NoError(t, LOG_DB.Create(log).Error)
	}

	timelines, err := GetGroupStatusTimelines([]string{"default", "vip"}, 1000, 1900, 300)
	require.NoError(t, err)
	require.Len(t, timelines, 2)

	byGroup := map[string]GroupStatusTimeline{}
	for _, timeline := range timelines {
		byGroup[timeline.Group] = timeline
	}

	defaultTimeline := byGroup["default"]
	require.Len(t, defaultTimeline.Buckets, 3)
	require.EqualValues(t, 2, defaultTimeline.Buckets[0].Total)
	require.EqualValues(t, 1, defaultTimeline.Buckets[0].Success)
	require.InDelta(t, 50, defaultTimeline.Buckets[0].SuccessRate, 0.001)
	require.False(t, defaultTimeline.Buckets[0].NoRequests)
	require.EqualValues(t, 1, defaultTimeline.Buckets[1].Total)
	require.InDelta(t, 100, defaultTimeline.Buckets[1].SuccessRate, 0.001)
	require.True(t, defaultTimeline.Buckets[2].NoRequests)
	require.InDelta(t, 100, defaultTimeline.Buckets[2].SuccessRate, 0.001)
	require.InDelta(t, 100, defaultTimeline.CurrentRate, 0.001)

	vipTimeline := byGroup["vip"]
	require.Len(t, vipTimeline.Buckets, 3)
	require.True(t, vipTimeline.Buckets[0].NoRequests)
	require.EqualValues(t, 1, vipTimeline.Buckets[2].Total)
	require.EqualValues(t, 0, vipTimeline.Buckets[2].Success)
	require.InDelta(t, 0, vipTimeline.Buckets[2].SuccessRate, 0.001)
	require.InDelta(t, 0, vipTimeline.CurrentRate, 0.001)
}

func TestGetGroupStatusTimelinesRequestOutcomesDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			// This test owns its logs table; never clear an existing database.
			require.False(t, db.Migrator().HasTable(&Log{}), "use a dedicated empty test database")
			require.NoError(t, db.AutoMigrate(&Log{}))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&Log{})) })

			previousLogDB, previousLogType := LOG_DB, common.LogDatabaseType()
			LOG_DB = db
			common.SetLogDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				LOG_DB = previousLogDB
				common.SetLogDatabaseType(previousLogType)
				initCol()
			})
			// DB deliberately remains the default SQLite fixture. All statistics
			// must use LOG_DB and its quoting when logs live in a separate engine.
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("log database version: %s", version)
			testGroupStatusRequestOutcomes(t)
		})
	}
}

func testGroupStatusRequestOutcomes(t *testing.T) {
	t.Helper()
	type counts struct {
		total   [3]int64
		success [3]int64
	}
	tests := []struct {
		name    string
		logs    []Log
		nullIDs []int
		want    map[string]counts
	}{
		{
			name: "successful retry counts once",
			logs: []Log{
				{RequestId: "success", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "success", Group: "default", Type: LogTypeError, CreatedAt: 1010},
				{RequestId: "success", Group: "default", Type: LogTypeConsume, CreatedAt: 1020},
			},
			want: map[string]counts{"default": {total: [3]int64{1, 0, 0}, success: [3]int64{1, 0, 0}}},
		},
		{
			name: "all retries fail once in final bucket",
			logs: []Log{
				{RequestId: "failure", Group: "default", Type: LogTypeError, CreatedAt: 1600},
				{RequestId: "failure", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "failure", Group: "default", Type: LogTypeError, CreatedAt: 1300},
			},
			want: map[string]counts{"default": {total: [3]int64{0, 0, 1}}},
		},
		{
			name: "cross group and bucket success belongs to final group",
			logs: []Log{
				{RequestId: "cross-success", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "cross-success", Group: "vip", Type: LogTypeError, CreatedAt: 1300},
				{RequestId: "cross-success", Group: "vip", Type: LogTypeConsume, CreatedAt: 1600},
			},
			want: map[string]counts{"vip": {total: [3]int64{0, 0, 1}, success: [3]int64{0, 0, 1}}},
		},
		{
			name: "same second failed retries use final inserted group",
			logs: []Log{
				{RequestId: "same-second", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "same-second", Group: "vip", Type: LogTypeError, CreatedAt: 1000},
			},
			want: map[string]counts{"vip": {total: [3]int64{1, 0, 0}}},
		},
		{
			name: "success wins regardless of error insertion order",
			logs: []Log{
				{RequestId: "success-wins", Group: "vip", Type: LogTypeConsume, CreatedAt: 1300},
				{RequestId: "success-wins", Group: "default", Type: LogTypeError, CreatedAt: 1300},
				{RequestId: "success-wins", Group: "default", Type: LogTypeError, CreatedAt: 1000},
			},
			want: map[string]counts{"vip": {total: [3]int64{0, 1, 0}, success: [3]int64{0, 1, 0}}},
		},
		{
			name: "hidden final groups do not leave intermediate failures",
			logs: []Log{
				{RequestId: "hidden-success", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "hidden-success", Group: "hidden", Type: LogTypeConsume, CreatedAt: 1300},
				{RequestId: "hidden-failure", Group: "vip", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "hidden-failure", Group: "hidden", Type: LogTypeError, CreatedAt: 1300},
				{RequestId: "hidden-only", Group: "hidden", Type: LogTypeConsume, CreatedAt: 1600},
			},
		},
		{
			name: "final outcomes at or after exclusive window end are omitted",
			logs: []Log{
				{RequestId: "success-after-window", Group: "default", Type: LogTypeError, CreatedAt: 1899},
				{RequestId: "success-after-window", Group: "default", Type: LogTypeConsume, CreatedAt: 1900},
				{RequestId: "failure-after-window", Group: "vip", Type: LogTypeError, CreatedAt: 1600},
				{RequestId: "failure-after-window", Group: "vip", Type: LogTypeError, CreatedAt: 2000},
			},
		},
		{
			name: "retry before window can complete at inclusive start",
			logs: []Log{
				{RequestId: "cross-start", Group: "default", Type: LogTypeError, CreatedAt: 999},
				{RequestId: "cross-start", Group: "vip", Type: LogTypeConsume, CreatedAt: 1000},
				{RequestId: "before-window", Group: "default", Type: LogTypeConsume, CreatedAt: 999},
				{RequestId: "at-end", Group: "default", Type: LogTypeConsume, CreatedAt: 1900},
			},
			want: map[string]counts{"vip": {total: [3]int64{1, 0, 0}, success: [3]int64{1, 0, 0}}},
		},
		{
			name: "empty and null legacy identifiers remain independent",
			logs: []Log{
				{Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
				{Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
				{Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{Group: "hidden", Type: LogTypeConsume, CreatedAt: 1000},
				{Group: "default", Type: LogTypeError, CreatedAt: 999},
				{Group: "default", Type: LogTypeError, CreatedAt: 1900},
			},
			nullIDs: []int{2, 3},
			want:    map[string]counts{"default": {total: [3]int64{4, 0, 0}, success: [3]int64{2, 0, 0}}},
		},
		{
			name: "different request identifiers remain independent",
			logs: []Log{
				{RequestId: "first", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "first", Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
				{RequestId: "second", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "second", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "third", Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
			},
			want: map[string]counts{"default": {total: [3]int64{3, 0, 0}, success: [3]int64{2, 0, 0}}},
		},
		{
			name: "unrelated log types do not become request outcomes",
			logs: []Log{
				{RequestId: "failure-with-management", Group: "default", Type: LogTypeError, CreatedAt: 1000},
				{RequestId: "failure-with-management", Group: "vip", Type: LogTypeManage, CreatedAt: 1600},
				{RequestId: "refund-only", Group: "default", Type: LogTypeRefund, CreatedAt: 1300},
				{Group: "vip", Type: LogTypeLogin, CreatedAt: 1600},
			},
			want: map[string]counts{"default": {total: [3]int64{1, 0, 0}}},
		},
		{
			name: "duplicate success records count once at latest success",
			logs: []Log{
				{RequestId: "duplicate-success", Group: "vip", Type: LogTypeConsume, CreatedAt: 1600},
				{RequestId: "duplicate-success", Group: "default", Type: LogTypeConsume, CreatedAt: 1000},
			},
			want: map[string]counts{"vip": {total: [3]int64{0, 0, 1}, success: [3]int64{0, 0, 1}}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.NoError(t, LOG_DB.Where("1 = 1").Delete(&Log{}).Error)
			for i := range tt.logs {
				require.NoError(t, LOG_DB.Create(&tt.logs[i]).Error)
			}
			for _, i := range tt.nullIDs {
				require.NoError(t, LOG_DB.Model(&Log{}).Where("id = ?", tt.logs[i].Id).UpdateColumn("request_id", nil).Error)
			}

			timelines, err := GetGroupStatusTimelines([]string{"default", "vip"}, 1000, 1900, 300)
			require.NoError(t, err)
			require.Len(t, timelines, 2)
			for i, group := range []string{"default", "vip"} {
				timeline := timelines[i]
				assert.Equal(t, group, timeline.Group)
				require.Len(t, timeline.Buckets, 3)
				want := tt.want[group]
				for j, bucket := range timeline.Buckets {
					assert.Equal(t, int64(1000+j*300), bucket.StartTs)
					assert.Equal(t, int64(1300+j*300), bucket.EndTs)
					assert.Equal(t, want.total[j], bucket.Total, "%s bucket %d total", group, j)
					assert.Equal(t, want.success[j], bucket.Success, "%s bucket %d success", group, j)
					assert.Equal(t, want.total[j] == 0, bucket.NoRequests, "%s bucket %d no requests", group, j)
					rate := float64(100)
					if want.total[j] != 0 {
						rate = float64(want.success[j]) * 100 / float64(want.total[j])
					}
					assert.InDelta(t, rate, bucket.SuccessRate, 0.001, "%s bucket %d rate", group, j)
					if j == 2 {
						assert.InDelta(t, rate, timeline.CurrentRate, 0.001, "%s current rate", group)
					}
				}
			}
		})
	}
}
