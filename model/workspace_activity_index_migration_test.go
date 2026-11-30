package model

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// Frozen pre-workspace-index schemas match the released QuotaData and Log
// definitions. Upgrade tests must not create the old schema from current tags.
type workspaceActivityLegacyQuotaData struct {
	Id        int
	UserID    int    `gorm:"index"`
	Username  string `gorm:"index:idx_qdt_model_user_name,priority:2;size:64;default:''"`
	ModelName string `gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt int64  `gorm:"bigint;index:idx_qdt_created_at,priority:2"`
	UseGroup  string `gorm:"index;size:64;default:''"`
	TokenID   int    `gorm:"index;default:0"`
	ChannelID int    `gorm:"index;default:0"`
	NodeName  string `gorm:"index;size:64;default:''"`
	TokenUsed int    `gorm:"default:0"`
	Count     int    `gorm:"default:0"`
	Quota     int    `gorm:"default:0"`
}

func (workspaceActivityLegacyQuotaData) TableName() string { return "quota_data" }

type workspaceActivityLegacyLog struct {
	Id                int   `gorm:"index:idx_created_at_id,priority:2;index:idx_user_id_id,priority:2"`
	UserId            int   `gorm:"index;index:idx_user_id_id,priority:1"`
	CreatedAt         int64 `gorm:"bigint;index:idx_created_at_id,priority:1;index:idx_created_at_type"`
	Type              int   `gorm:"index:idx_created_at_type"`
	Content           string
	Username          string `gorm:"index;index:index_username_model_name,priority:2;default:''"`
	TokenName         string `gorm:"index;default:''"`
	ModelName         string `gorm:"index;index:index_username_model_name,priority:1;default:''"`
	Quota             int    `gorm:"default:0"`
	PromptTokens      int    `gorm:"default:0"`
	CompletionTokens  int    `gorm:"default:0"`
	UseTime           int    `gorm:"default:0"`
	IsStream          bool
	ChannelId         int    `gorm:"index"`
	ChannelName       string `gorm:"->"`
	TokenId           int    `gorm:"default:0;index"`
	Group             string `gorm:"index"`
	Ip                string `gorm:"index;default:''"`
	RequestId         string `gorm:"type:varchar(64);index:idx_logs_request_id;default:''"`
	UpstreamRequestId string `gorm:"type:varchar(128);index:idx_logs_upstream_request_id;default:''"`
	Other             string
}

func (workspaceActivityLegacyLog) TableName() string { return "logs" }

type workspaceActivityDatabaseIndex struct {
	Columns []string
	Unique  bool
}

func workspaceActivityDatabaseIndexes(t *testing.T, db *gorm.DB, table string) map[string]workspaceActivityDatabaseIndex {
	t.Helper()
	result := make(map[string]workspaceActivityDatabaseIndex)
	if db.Dialector.Name() == "postgres" {
		// The pinned GORM PostgreSQL driver reports attribute/table order in
		// GetIndexes, not index-key order. Read indkey ordinality explicitly.
		var columns []struct {
			Name       string
			IsUnique   bool
			ColumnName string
		}
		require.NoError(t, db.Raw(`SELECT idx.relname AS name, i.indisunique AS is_unique, a.attname AS column_name
			FROM pg_class tbl JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
			JOIN pg_index i ON i.indrelid = tbl.oid JOIN pg_class idx ON idx.oid = i.indexrelid
			JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS key(attnum, position) ON true
			JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = key.attnum
			WHERE ns.nspname = current_schema() AND tbl.relname = ?
			ORDER BY idx.relname, key.position`, table).Scan(&columns).Error)
		for _, column := range columns {
			definition := result[column.Name]
			definition.Unique = column.IsUnique
			definition.Columns = append(definition.Columns, column.ColumnName)
			result[column.Name] = definition
		}
		return result
	}
	if db.Dialector.Name() != "sqlite" {
		indexes, err := db.Migrator().GetIndexes(table)
		require.NoError(t, err)
		for _, index := range indexes {
			unique, known := index.Unique()
			require.True(t, known)
			result[index.Name()] = workspaceActivityDatabaseIndex{Columns: index.Columns(), Unique: unique}
		}
		return result
	}
	var indexes []struct {
		Name   string
		Unique int
	}
	require.NoError(t, db.Raw("PRAGMA index_list('"+table+"')").Scan(&indexes).Error)
	for _, index := range indexes {
		var columns []struct{ Name string }
		require.NoError(t, db.Raw("PRAGMA index_info('"+index.Name+"')").Scan(&columns).Error)
		definition := workspaceActivityDatabaseIndex{Unique: index.Unique == 1}
		for _, column := range columns {
			definition.Columns = append(definition.Columns, column.Name)
		}
		result[index.Name] = definition
	}
	return result
}

func TestWorkspaceActivityIndexMigrationMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		for _, upgrade := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/upgrade=%t", engine, upgrade), func(t *testing.T) {
				db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
				logDB, _ := openWorkspaceActivityTestDatabase(t, engine, true)
				for _, target := range []struct {
					db    *gorm.DB
					table any
				}{{db, &QuotaData{}}, {db, &Log{}}, {logDB, &Log{}}} {
					require.False(t, target.db.Migrator().HasTable(target.table), "requires dedicated empty databases")
					t.Cleanup(func() { assert.NoError(t, target.db.Migrator().DropTable(target.table)) })
				}
				if upgrade {
					require.NoError(t, db.AutoMigrate(&workspaceActivityLegacyQuotaData{}, &workspaceActivityLegacyLog{}))
					require.NoError(t, logDB.AutoMigrate(&workspaceActivityLegacyLog{}))
					assert.False(t, db.Migrator().HasIndex(&QuotaData{}, "idx_qdt_user_created_at"))
					assert.False(t, logDB.Migrator().HasIndex(&Log{}, "idx_logs_user_created_at_id"))
				} else {
					require.NoError(t, db.AutoMigrate(&QuotaData{}, &Log{}))
					require.NoError(t, logDB.AutoMigrate(&Log{}))
				}
				quota := QuotaData{UserID: 41, Username: "existing-user", ModelName: "existing-model", CreatedAt: 1800000000, UseGroup: "research", TokenID: 31, ChannelID: 29, NodeName: "master", TokenUsed: 456, Count: 7, Quota: 123}
				entry := Log{UserId: 41, CreatedAt: 1800000000, Type: LogTypeConsume, Content: "existing-content", Username: "existing-user", TokenName: "existing-token", ModelName: "existing-model", Quota: 123, PromptTokens: 100, CompletionTokens: 356, UseTime: 9, IsStream: true, ChannelId: 29, TokenId: 31, Group: "research", Ip: "192.0.2.1", RequestId: "existing-request", UpstreamRequestId: "existing-upstream-request", Other: `{"existing":"metadata"}`}
				require.NoError(t, db.Create(&quota).Error)
				mainEntry, separateEntry := entry, entry
				// Upgrade fixtures are inserted before the new nullable token-total
				// column exists; omit it as a released binary would.
				require.NoError(t, db.Omit("TotalTokens").Create(&mainEntry).Error)
				require.NoError(t, logDB.Omit("TotalTokens").Create(&separateEntry).Error)
				beforeQuotaIndexes := workspaceActivityDatabaseIndexes(t, db, "quota_data")
				beforeMainLogIndexes := workspaceActivityDatabaseIndexes(t, db, "logs")
				beforeLogIndexes := workspaceActivityDatabaseIndexes(t, logDB, "logs")
				recorder := &migrationSQLRecorder{}
				for pass := 0; pass < 2; pass++ {
					recorder.reset()
					// These are the exact AutoMigrate operations applied to the
					// affected models by main and separately configured log startup.
					require.NoError(t, db.Session(&gorm.Session{Logger: recorder}).AutoMigrate(&QuotaData{}, &Log{}))
					require.NoError(t, logDB.Session(&gorm.Session{Logger: recorder}).AutoMigrate(&Log{}))
					if pass == 1 {
						for _, statement := range recorder.statements {
							upper := strings.ToUpper(strings.TrimSpace(statement))
							for _, operation := range []string{"CREATE ", "ALTER ", "DROP ", "RENAME "} {
								assert.False(t, strings.HasPrefix(upper, operation), "second migration must not change schema: %s", statement)
							}
						}
					}
					var gotQuota QuotaData
					var gotMain, gotSeparate Log
					require.NoError(t, db.First(&gotQuota, quota.Id).Error)
					require.NoError(t, db.First(&gotMain, mainEntry.Id).Error)
					require.NoError(t, logDB.First(&gotSeparate, separateEntry.Id).Error)
					assert.Equal(t, quota, gotQuota)
					assert.Equal(t, mainEntry, gotMain)
					assert.Equal(t, separateEntry, gotSeparate)
				}
				for _, target := range []struct {
					db       *gorm.DB
					table    string
					before   map[string]workspaceActivityDatabaseIndex
					newIndex string
					columns  []string
				}{
					{db, "quota_data", beforeQuotaIndexes, "idx_qdt_user_created_at", []string{"user_id", "created_at"}},
					{db, "logs", beforeMainLogIndexes, "idx_logs_user_created_at_id", []string{"user_id", "created_at", "id"}},
					{logDB, "logs", beforeLogIndexes, "idx_logs_user_created_at_id", []string{"user_id", "created_at", "id"}},
				} {
					after := workspaceActivityDatabaseIndexes(t, target.db, target.table)
					for name, definition := range target.before {
						assert.Equal(t, definition, after[name], "existing index %s must retain its columns and uniqueness", name)
					}
					assert.Equal(t, workspaceActivityDatabaseIndex{Columns: target.columns}, after[target.newIndex])
					expected := make(map[string]workspaceActivityDatabaseIndex, len(target.before)+2)
					for name, definition := range target.before {
						expected[name] = definition
					}
					expected[target.newIndex] = workspaceActivityDatabaseIndex{Columns: target.columns}
					if target.table == "logs" {
						// The released log schema also predates the token backfill
						// index; the current model adds both indexes on upgrade.
						expected["idx_logs_total_tokens_id"] = workspaceActivityDatabaseIndex{Columns: []string{"total_tokens", "id"}}
					}
					assert.Equal(t, expected, after, "preserve old indexes and add only the current model indexes")
				}
				// Primary-key uniqueness and automatic ID allocation must survive
				// both migrations; no unique business constraint is added or removed.
				require.Error(t, db.Create(&quota).Error)
				require.Error(t, db.Create(&mainEntry).Error)
				require.Error(t, logDB.Create(&separateEntry).Error)
				nextQuota, nextMain, nextSeparate := quota, mainEntry, separateEntry
				nextQuota.Id, nextMain.Id, nextSeparate.Id = 0, 0, 0
				require.NoError(t, db.Create(&nextQuota).Error)
				require.NoError(t, db.Create(&nextMain).Error)
				require.NoError(t, logDB.Create(&nextSeparate).Error)
				assert.Greater(t, nextQuota.Id, quota.Id)
				assert.Greater(t, nextMain.Id, mainEntry.Id)
				assert.Greater(t, nextSeparate.Id, separateEntry.Id)
			})
		}
	}
}

func TestWorkspaceActivityIndexedQueryPlans(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, _ := openWorkspaceActivityTestDatabase(t, engine, false)
			logDB, _ := openWorkspaceActivityTestDatabase(t, engine, true)
			require.False(t, db.Migrator().HasTable(&QuotaData{}))
			require.False(t, logDB.Migrator().HasTable(&Log{}))
			require.NoError(t, db.AutoMigrate(&QuotaData{}))
			require.NoError(t, logDB.AutoMigrate(&Log{}))
			t.Cleanup(func() {
				assert.NoError(t, db.Migrator().DropTable(&QuotaData{}))
				assert.NoError(t, logDB.Migrator().DropTable(&Log{}))
			})
			const now int64 = 1800000000
			var quotas []QuotaData
			var logs []Log
			// Interleave 256 users over 256 hours, as chronological production
			// writes do. The wide user population makes the combined predicate
			// selective; tiny tables can legitimately favor a single-column
			// index. This verifies index access, not a timing threshold.
			for hour := int64(0); hour < 256; hour++ {
				for userID := 41; userID < 297; userID++ {
					createdAt := now - hour*3600
					quotas = append(quotas, QuotaData{UserID: userID, CreatedAt: createdAt, Count: 1, Quota: 10, TokenUsed: 100})
					if userID < 49 {
						logs = append(logs, Log{UserId: userID, CreatedAt: createdAt, Type: LogTypeConsume})
					}
				}
			}
			require.NoError(t, db.CreateInBatches(&quotas, 128).Error)
			require.NoError(t, logDB.CreateInBatches(&logs, 128).Error)
			analyze := "ANALYZE "
			if engine == "mysql" {
				analyze = "ANALYZE TABLE "
			}
			require.NoError(t, db.Exec(analyze+"quota_data").Error)
			require.NoError(t, logDB.Exec(analyze+"logs").Error)
			previousDB, previousLogDB, previousExport := DB, LOG_DB, common.DataExportEnabled
			previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			recorder := &migrationSQLRecorder{}
			DB, LOG_DB, common.DataExportEnabled = db.Session(&gorm.Session{Logger: recorder}), logDB.Session(&gorm.Session{Logger: recorder}), true
			common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
			t.Cleanup(func() {
				DB, LOG_DB, common.DataExportEnabled = previousDB, previousLogDB, previousExport
				common.SetDatabaseTypes(previousMainType, previousLogType)
			})
			result, err := GetUserWorkspaceActivity(context.Background(), 41, WorkspaceActivityOptions{Logs: true, Usage: true, Now: now, StartTimestamp: now - 26*3600, EndTimestamp: now})
			require.NoError(t, err)
			require.Len(t, result.Logs.Items, 5)
			require.Len(t, result.Usage.Hourly, 27)
			assert.EqualValues(t, 27, result.Usage.Count)
			detailed, err := GetUserWorkspaceActivity(context.Background(), 41, WorkspaceActivityOptions{Usage: true, Now: now, StartTimestamp: now - 3600, EndTimestamp: now, UsageBucketSeconds: 300})
			require.NoError(t, err)
			require.Len(t, detailed.Usage.Hourly, 2)
			assert.EqualValues(t, 2, detailed.Usage.Count)
			queries := append([]string(nil), recorder.statements...)
			require.Len(t, queries, 3)
			for _, query := range queries {
				target, index := logDB, "idx_logs_user_created_at_id"
				if strings.Contains(query, "quota_data") {
					target, index = db, "idx_qdt_user_created_at"
				}
				var plan string
				switch engine {
				case "sqlite":
					var rows []struct{ Detail string }
					require.NoError(t, target.Raw("EXPLAIN QUERY PLAN "+query).Scan(&rows).Error)
					for _, row := range rows {
						plan += row.Detail + "\n"
					}
					// Numeric subhour grouping can sort the few resulting buckets;
					// its input scan must still use the user/time index below.
					if !strings.Contains(query, " % ") {
						assert.NotContains(t, plan, "TEMP B-TREE")
					}
				case "mysql":
					require.NoError(t, target.Raw("EXPLAIN FORMAT=JSON "+query).Scan(&plan).Error)
					assert.Contains(t, plan, `"key": "`+index+`"`, "the selected key, not only possible_keys, must constrain user and time")
				case "postgres":
					require.NoError(t, target.Raw("EXPLAIN (FORMAT JSON) "+query).Scan(&plan).Error)
					assert.Contains(t, plan, `"Index Name": "`+index+`"`)
				}
				assert.Contains(t, plan, index, "the query must restrict reads by user and time")
				t.Logf("%s query plan: %s", index, plan)
			}
		})
	}
}
