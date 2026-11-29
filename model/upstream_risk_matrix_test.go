package model

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// Adding the diagnostic tables must leave existing business data untouched.
func TestUpstreamRiskDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			for _, upgrade := range []bool{false, true} {
				name := "fresh"
				if upgrade {
					name = "upgrade"
				}
				t.Run(name, func(t *testing.T) {
					db := openBlobUpgradeDatabase(t, engine)
					for _, table := range []any{&UpstreamRiskRecord{}, &UpstreamRiskPayload{}} {
						require.False(t, db.Migrator().HasTable(table), "requires an empty, dedicated test database")
					}
					t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(&UpstreamRiskPayload{}, &UpstreamRiskRecord{})) })
					var fixture blobUpgradeFixture
					if upgrade {
						fixture = seedBlobUpgradeFixture(t, db, false)
					}
					// These diagnostics always use main DB, even with separate logs.
					logDB, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
					require.NoError(t, err)
					connection, err := logDB.DB()
					require.NoError(t, err)
					t.Cleanup(func() { assert.NoError(t, connection.Close()) })
					previousLogDB, previousLogType := LOG_DB, common.LogDatabaseType()
					LOG_DB = logDB
					common.SetLogDatabaseType(common.DatabaseTypeSQLite)
					t.Cleanup(func() { LOG_DB = previousLogDB; common.SetLogDatabaseType(previousLogType) })
					require.NoError(t, migrateLOGDB())
					for range 2 {
						require.NoError(t, db.AutoMigrate(&UpstreamRiskRecord{}, &UpstreamRiskPayload{}))
					}
					assert.False(t, logDB.Migrator().HasTable(&UpstreamRiskRecord{}))
					assert.False(t, logDB.Migrator().HasTable(&UpstreamRiskPayload{}))
					if upgrade {
						var ticket blobUpgradeLegacyTicket
						require.NoError(t, db.First(&ticket, fixture.ticket.Id).Error)
						assert.Equal(t, fixture.ticket, ticket)
						var invoice blobUpgradeLegacyInvoice
						require.NoError(t, db.First(&invoice, fixture.invoice.Id).Error)
						assert.Equal(t, fixture.invoice, invoice)
						var audits []blobUpgradeLegacyAudit
						require.NoError(t, db.Order("slot ASC").Find(&audits).Error)
						assert.Equal(t, fixture.audits, audits, "adding diagnostic tables must preserve existing audit data")
						duplicateMessage := fixture.ticket
						duplicateMessage.Id, duplicateMessage.StorageName = 0, "another-image.png"
						assert.Error(t, db.Create(&duplicateMessage).Error, "existing message attachment uniqueness must survive migration")
						duplicateStorage := fixture.ticket
						duplicateStorage.Id, duplicateStorage.MessageId = 0, fixture.ticket.MessageId+1
						assert.Error(t, db.Create(&duplicateStorage).Error, "existing storage-name uniqueness must survive migration")
						for _, path := range fixture.paths {
							assert.FileExists(t, path)
						}
						var option Option
						require.NoError(t, db.Where(map[string]any{"key": "ExistingDeploymentSetting"}).First(&option).Error)
						assert.Equal(t, "preserve-existing-value", option.Value)
					}
					verifyUpstreamRiskStorage(t, db)
				})
			}
		})
	}
}

func verifyUpstreamRiskStorage(t *testing.T, db *gorm.DB) {
	t.Helper()
	ctx := context.Background()
	payload := bytes.Repeat([]byte{0, 39, 92, 255}, 17*1024)
	rows := []UpstreamRiskRecord{
		{CreatedAt: 1800000000, RequestID: "risk-first", UserID: 1, Username: "用户一", TokenID: 11, TokenName: "教学令牌", ChannelID: 5, ModelName: "model-a", Group: "default", CaptureComplete: true},
		{CreatedAt: 1800000001, RequestID: "risk-second", UserID: 2, Username: "user-two", TokenID: 12, TokenName: "second-token", ChannelID: 6, ModelName: "model-b", Group: "paid", CaptureComplete: true},
		{CreatedAt: 1800000001, RequestID: "risk-third", UserID: 1, Username: "用户一", TokenID: 11, TokenName: "教学令牌", ChannelID: 5, ModelName: "model-a", Group: "default", CaptureComplete: false},
	}
	rows[0].NodeName, rows[0].ClientIP = "node-a", "203.0.113.1"
	rows[1].NodeName, rows[1].ClientIP = "node-b", "203.0.113.2"
	rows[2].NodeName, rows[2].ClientIP = "node-a", "203.0.113.1"
	for i := range rows {
		require.NoError(t, CreateUpstreamRiskRecord(ctx, &rows[i], payload))
		require.Positive(t, rows[i].ID)
	}
	loaded, stored, err := GetUpstreamRiskRecord(ctx, rows[0].ID)
	require.NoError(t, err)
	assert.Equal(t, rows[0], loaded)
	assert.Equal(t, payload, stored, "binary payload above MySQL BLOB size must round-trip")
	filter := UpstreamRiskFilter{Page: 1, PageSize: 2}
	listed, total, err := ListUpstreamRiskRecords(ctx, filter)
	require.NoError(t, err)
	assert.EqualValues(t, 3, total)
	require.Len(t, listed, 2)
	assert.Equal(t, []int64{rows[2].ID, rows[1].ID}, []int64{listed[0].ID, listed[1].ID})
	filter.Page = 2
	listed, total, err = ListUpstreamRiskRecords(ctx, filter)
	require.NoError(t, err)
	assert.EqualValues(t, 3, total)
	require.Len(t, listed, 1)
	assert.Equal(t, rows[0].ID, listed[0].ID)
	for _, item := range []struct {
		name   string
		filter UpstreamRiskFilter
		ids    []int64
	}{
		{"time_range", UpstreamRiskFilter{Start: 1800000001, End: 1800000001}, []int64{rows[2].ID, rows[1].ID}},
		{"username", UpstreamRiskFilter{Username: "用户一"}, []int64{rows[2].ID, rows[0].ID}},
		{"user_id", UpstreamRiskFilter{UserID: 1}, []int64{rows[2].ID, rows[0].ID}},
		{"token_name", UpstreamRiskFilter{TokenName: "教学令牌"}, []int64{rows[2].ID, rows[0].ID}},
		{"token_id", UpstreamRiskFilter{TokenID: 12}, []int64{rows[1].ID}},
		{"node", UpstreamRiskFilter{NodeName: "node-a"}, []int64{rows[2].ID, rows[0].ID}},
		{"client_ip", UpstreamRiskFilter{ClientIP: "203.0.113.2"}, []int64{rows[1].ID}},
		{"model", UpstreamRiskFilter{ModelName: "model-b"}, []int64{rows[1].ID}},
		{"request", UpstreamRiskFilter{RequestID: "risk-first"}, []int64{rows[0].ID}},
		{"channel", UpstreamRiskFilter{ChannelID: 6}, []int64{rows[1].ID}},
		{"group", UpstreamRiskFilter{Group: "paid"}, []int64{rows[1].ID}},
		{"combined", UpstreamRiskFilter{Username: "用户一", TokenName: "教学令牌", ChannelID: 5, ModelName: "model-a", Group: "default", Start: 1800000001}, []int64{rows[2].ID}},
		{"exact_text", UpstreamRiskFilter{Username: "%"}, nil},
		{"sql_literal", UpstreamRiskFilter{Username: "user-two' OR 1=1 --"}, nil},
	} {
		t.Run(item.name, func(t *testing.T) {
			item.filter.Page, item.filter.PageSize = 1, 20
			listed, total, err := ListUpstreamRiskRecords(ctx, item.filter)
			require.NoError(t, err)
			assert.EqualValues(t, len(item.ids), total)
			var ids []int64
			for _, row := range listed {
				ids = append(ids, row.ID)
			}
			assert.Equal(t, item.ids, ids)
		})
	}
	var walked []int64
	require.NoError(t, WalkUpstreamRiskRecords(ctx, UpstreamRiskFilter{Username: "用户一"}, func(row UpstreamRiskRecord, data []byte) error {
		walked = append(walked, row.ID)
		assert.Equal(t, payload, data)
		return nil
	}))
	assert.Equal(t, []int64{rows[0].ID, rows[2].ID}, walked)
	stop := errors.New("client stopped download")
	assert.ErrorIs(t, WalkUpstreamRiskRecords(ctx, UpstreamRiskFilter{}, func(UpstreamRiskRecord, []byte) error { return stop }), stop)
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	assert.ErrorIs(t, WalkUpstreamRiskRecords(canceled, UpstreamRiskFilter{}, func(UpstreamRiskRecord, []byte) error { t.Fatal("canceled export must not visit records"); return nil }), context.Canceled)
	for range 2 {
		require.NoError(t, db.AutoMigrate(&UpstreamRiskRecord{}, &UpstreamRiskPayload{}))
	}
	_, stored, err = GetUpstreamRiskRecord(ctx, rows[0].ID)
	require.NoError(t, err)
	assert.Equal(t, payload, stored, "repeated migration must retain existing payloads")
	var count int64
	require.NoError(t, db.Model(&UpstreamRiskPayload{}).Count(&count).Error)
	assert.EqualValues(t, 3, count, "one payload is stored per record")
	_, _, err = GetUpstreamRiskRecord(ctx, rows[2].ID+100)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	// Failing the payload insert must roll back the searchable metadata too.
	conflictID := rows[2].ID + 1000
	require.NoError(t, db.Create(&UpstreamRiskPayload{RecordID: conflictID, Data: payload}).Error)
	conflicting := UpstreamRiskRecord{ID: conflictID, CreatedAt: 1800000002, RequestID: "rolled-back"}
	assert.Error(t, CreateUpstreamRiskRecord(ctx, &conflicting, payload))
	require.NoError(t, db.Model(&UpstreamRiskRecord{}).Where("id = ?", conflictID).Count(&count).Error)
	assert.Zero(t, count, "a payload failure must not leave an undownloadable list entry")
	require.NoError(t, db.Delete(&UpstreamRiskPayload{}, "record_id = ?", conflictID).Error)
}

// Export must include every matching record across a metadata batch boundary,
// without chasing records created after that download began.
func TestUpstreamRiskExportSnapshot(t *testing.T) {
	db := openBlobUpgradeDatabase(t, "sqlite")
	require.NoError(t, db.AutoMigrate(&UpstreamRiskRecord{}, &UpstreamRiskPayload{}))
	ctx := context.Background()
	var expected []int64
	for i := range 101 {
		row := UpstreamRiskRecord{CreatedAt: 1800000000 + int64(i), Username: "export-user"}
		require.NoError(t, CreateUpstreamRiskRecord(ctx, &row, []byte("payload")))
		expected = append(expected, row.ID)
	}
	var ids []int64
	err := WalkUpstreamRiskRecords(ctx, UpstreamRiskFilter{Username: "export-user"}, func(row UpstreamRiskRecord, data []byte) error {
		ids = append(ids, row.ID)
		assert.Equal(t, []byte("payload"), data)
		if len(ids) == 1 {
			addedDuringExport := UpstreamRiskRecord{CreatedAt: 1800001000, Username: "export-user"}
			require.NoError(t, CreateUpstreamRiskRecord(ctx, &addedDuringExport, []byte("later payload")))
		}
		return nil
	})
	require.NoError(t, err)
	assert.Equal(t, expected, ids)
}
