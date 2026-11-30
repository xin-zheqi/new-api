package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestAdminQueryDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			var dialector gorm.Dialector
			switch engine {
			case "mysql":
				dsn := os.Getenv("TEST_ADMIN_QUERY_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_ADMIN_QUERY_MYSQL_DSN is not configured")
				}
				dialector = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_ADMIN_QUERY_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_ADMIN_QUERY_POSTGRES_DSN is not configured")
				}
				dialector = postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true})
			default:
				dialector = sqlite.Open(filepath.Join(t.TempDir(), "admin-query.db"))
			}
			db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
			require.NoError(t, err)
			connection, err := db.DB()
			require.NoError(t, err)
			connection.SetMaxOpenConns(1)
			t.Cleanup(func() { assert.NoError(t, connection.Close()) })
			var version string
			versionSQL := "SELECT version()"
			if engine == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionSQL).Scan(&version).Error)
			t.Logf("Database %s: %s", engine, version)
			tables := []interface{}{&Channel{}, &Task{}, &TaskPlugin{}, &Ticket{}, &InvoiceApplication{}, &InvoiceApplicationItem{}, &User{}}
			for _, table := range tables {
				require.False(t, db.Migrator().HasTable(table), "requires an empty dedicated admin query database")
			}
			require.NoError(t, db.AutoMigrate(tables...))
			t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(tables...)) })
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(engine))
			initCol()
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
			})

			t.Run("plugin_overview_preserves_metadata_and_loads_active_source_only", func(t *testing.T) {
				plugins := []TaskPlugin{
					{Key: "alpha", APIVersion: 1, Version: "1.0.0", Source: "historical-source", SourceHash: "historical-hash", Enabled: true, CreatedAt: 10, Remark: "historical"},
					{Key: "alpha", APIVersion: 1, Version: "2.0.0", Source: "active-source", SourceHash: "active-hash", Active: true, Enabled: true, CreatedAt: 20, Remark: "active"},
					{Key: "beta", APIVersion: 1, Version: "1.0.0", Source: "disabled-source", SourceHash: "disabled-hash", Active: true, Enabled: false, CreatedAt: 30, Remark: "disabled"},
				}
				require.NoError(t, db.Create(&plugins).Error)
				overview, err := ListTaskPlugins()
				require.NoError(t, err)
				metadata := []TaskPlugin{plugins[1], plugins[0], plugins[2]}
				metadata[1].Source = ""
				assert.Equal(t, metadata, overview)
				historical, err := GetTaskPluginVersion("alpha", "1.0.0")
				require.NoError(t, err)
				assert.Equal(t, plugins[0], *historical)
			})

			t.Run("plugin_usage_counts_preserve_channel_and_task_semantics", func(t *testing.T) {
				alphaSetting := `{"task_plugin_key":"alpha"}`
				betaSetting := `{"task_plugin_key":"beta"}`
				invalidSetting := "invalid-json"
				channels := []Channel{
					{Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Name: "alpha-a", Key: "keep-alpha-a", Setting: &alphaSetting},
					{Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Name: "alpha-b", Key: "keep-alpha-b", Setting: &alphaSetting},
					{Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusManuallyDisabled, Name: "disabled", Key: "keep-disabled", Setting: &alphaSetting},
					{Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Name: "beta", Key: "keep-beta", Setting: &betaSetting},
					{Type: 1, Status: common.ChannelStatusEnabled, Name: "other-type", Key: "keep-other", Setting: &alphaSetting},
					{Type: constant.ChannelTypeTaskPlugin, Status: common.ChannelStatusEnabled, Name: "invalid", Key: "keep-invalid", Setting: &invalidSetting},
				}
				require.NoError(t, db.Create(&channels).Error)
				tasks := []Task{
					{Platform: "alpha", Status: TaskStatusSubmitted},
					{Platform: "alpha", Status: TaskStatusInProgress},
					{Platform: "alpha", Status: TaskStatusSuccess},
					{Platform: "alpha", Status: TaskStatusFailure},
					{Platform: "beta", Status: TaskStatusQueued},
					{Platform: "unrelated", Status: TaskStatusQueued},
				}
				require.NoError(t, db.Create(&tasks).Error)
				usage, err := GetTaskPluginUsageCounts([]string{"alpha", "beta", "empty"})
				require.NoError(t, err)
				assert.Equal(t, map[string]TaskPluginUsageCounts{
					"alpha": {ChannelCount: 2, InFlightCount: 2},
					"beta":  {ChannelCount: 1, InFlightCount: 1},
					"empty": {},
				}, usage)
				refs, inFlight, err := GetTaskPluginUsage("alpha")
				require.NoError(t, err)
				assert.ElementsMatch(t, []TaskPluginChannelRef{{Id: channels[0].Id, Name: "alpha-a"}, {Id: channels[1].Id, Name: "alpha-b"}}, refs)
				assert.Equal(t, int64(2), inFlight)
				var repaired Channel
				require.NoError(t, db.First(&repaired, channels[5].Id).Error)
				assert.Nil(t, repaired.Setting)
				assert.Equal(t, "keep-invalid", repaired.Key)
				assert.Equal(t, "invalid", repaired.Name)
				empty, err := GetTaskPluginUsageCounts(nil)
				require.NoError(t, err)
				assert.Empty(t, empty)
			})

			t.Run("admin_lists_preserve_filters_pagination_and_user_visibility", func(t *testing.T) {
				users := []User{
					{Username: "active-admin-query", DisplayName: "Active researcher", Password: "private-password", Email: "active@example.test", AffCode: "active-admin-query"},
					{Username: "deleted-admin-query", DisplayName: "Deleted researcher", Password: "private-password", Email: "deleted@example.test", AffCode: "deleted-admin-query"},
				}
				require.NoError(t, db.Create(&users).Error)
				require.NoError(t, db.Delete(&users[1]).Error)
				tickets := []Ticket{
					{UserId: users[0].Id, Title: "Active ticket", Status: TicketStatusWaitingAdmin, LastMessageAt: 30},
					{UserId: users[1].Id, Title: "Deleted user ticket", Status: TicketStatusClosed, LastMessageAt: 20},
					{UserId: 9999, Title: "Missing user ticket", Status: TicketStatusClosed, LastMessageAt: 10},
				}
				require.NoError(t, db.Create(&tickets).Error)
				invoices := []InvoiceApplication{
					{UserId: users[0].Id, InvoiceTitle: "Active invoice", Status: InvoiceApplicationStatusPending, CreatedAt: 30},
					{UserId: users[1].Id, InvoiceTitle: "Deleted user invoice", Status: InvoiceApplicationStatusCompleted, CreatedAt: 20},
					{UserId: 9999, InvoiceTitle: "Missing user invoice", Status: InvoiceApplicationStatusCompleted, CreatedAt: 10},
				}
				require.NoError(t, db.Create(&invoices).Error)
				require.NoError(t, db.Create(&InvoiceApplicationItem{InvoiceApplicationId: invoices[0].Id, PlanTitle: "Invoice item", TopUpId: 10}).Error)
				listedTickets, totalTickets, err := ListAdminTickets(TicketAdminFilter{}, 0, 20)
				require.NoError(t, err)
				assert.Equal(t, int64(3), totalTickets)
				require.Len(t, listedTickets, 3)
				assert.Equal(t, tickets[0].Id, listedTickets[0].Id)
				require.NotNil(t, listedTickets[0].User)
				assert.Empty(t, listedTickets[0].User.Password)
				assert.Nil(t, listedTickets[1].User)
				assert.Nil(t, listedTickets[2].User)
				listedInvoices, totalInvoices, err := ListInvoiceApplications(InvoiceAdminFilter{}, 0, 20)
				require.NoError(t, err)
				assert.Equal(t, int64(3), totalInvoices)
				require.Len(t, listedInvoices, 3)
				assert.Equal(t, invoices[0].Id, listedInvoices[0].Id)
				require.NotNil(t, listedInvoices[0].User)
				assert.Empty(t, listedInvoices[0].User.Password)
				require.NotNil(t, listedInvoices[1].User, "invoices preserve the existing unscoped user preload")
				assert.Nil(t, listedInvoices[2].User)
				require.Len(t, listedInvoices[0].Items, 1)
				assert.Equal(t, InvoiceItemTypeTopUp, listedInvoices[0].Items[0].ItemType)
				for _, keyword := range []string{"Deleted researcher", "deleted@example.test"} {
					listedTickets, totalTickets, err = ListAdminTickets(TicketAdminFilter{Keyword: keyword}, 0, 20)
					require.NoError(t, err)
					assert.Equal(t, int64(1), totalTickets)
					require.Len(t, listedTickets, 1)
					assert.Equal(t, tickets[1].Id, listedTickets[0].Id)
					listedInvoices, totalInvoices, err = ListInvoiceApplications(InvoiceAdminFilter{Keyword: keyword}, 0, 20)
					require.NoError(t, err)
					assert.Equal(t, int64(1), totalInvoices)
					require.Len(t, listedInvoices, 1)
					assert.Equal(t, invoices[1].Id, listedInvoices[0].Id)
				}
				listedTickets, totalTickets, err = ListAdminTickets(TicketAdminFilter{Status: TicketStatusClosed}, 1, 1)
				require.NoError(t, err)
				assert.Equal(t, int64(2), totalTickets)
				require.Len(t, listedTickets, 1)
				assert.Equal(t, tickets[2].Id, listedTickets[0].Id)
				listedInvoices, totalInvoices, err = ListInvoiceApplications(InvoiceAdminFilter{Status: InvoiceApplicationStatusCompleted}, 1, 1)
				require.NoError(t, err)
				assert.Equal(t, int64(2), totalInvoices)
				require.Len(t, listedInvoices, 1)
				assert.Equal(t, invoices[2].Id, listedInvoices[0].Id)
			})
		})
	}
}
