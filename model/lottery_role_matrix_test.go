package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func openLotteryRoleTestDatabase(t *testing.T, engine string, logDatabase bool) *gorm.DB {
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
		dialector = sqlite.Open(filepath.Join(t.TempDir(), "lottery.db"))
	}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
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
	return db
}

func openLotteryRoleMatrixDatabases(t *testing.T, engine string) (*gorm.DB, *gorm.DB) {
	t.Helper()
	db := openLotteryRoleTestDatabase(t, engine, false)
	logDB := openLotteryRoleTestDatabase(t, engine, true)
	mainModels := []interface{}{&User{}, &Lottery{}, &LotteryRound{}, &LotteryEntry{}, &LotteryPrize{}}
	for _, model := range mainModels {
		require.False(t, db.Migrator().HasTable(model), "requires a dedicated empty lottery test database")
	}
	require.False(t, logDB.Migrator().HasTable(&Log{}), "requires a dedicated empty lottery log database")
	require.NoError(t, db.AutoMigrate(mainModels...))
	require.NoError(t, logDB.AutoMigrate(&Log{}))
	t.Cleanup(func() {
		assert.NoError(t, logDB.Migrator().DropTable(&Log{}))
		for i := len(mainModels) - 1; i >= 0; i-- {
			assert.NoError(t, db.Migrator().DropTable(mainModels[i]))
		}
	})
	return db, logDB
}

func withLotteryRoleMatrixState(t *testing.T, engine string, db, logDB *gorm.DB, master bool) {
	t.Helper()
	previousDB, previousLogDB := DB, LOG_DB
	previousMaster, previousRedis := common.IsMasterNode, common.RedisEnabled
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{"LotteryEnabled": "true"}
	common.OptionMapRWMutex.Unlock()
	DB, LOG_DB, common.IsMasterNode, common.RedisEnabled = db, logDB, master, false
	common.SetDatabaseTypes(common.DatabaseType(engine), common.DatabaseType(engine))
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB, common.IsMasterNode, common.RedisEnabled = previousDB, previousLogDB, previousMaster, previousRedis
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
		common.SetDatabaseTypes(previousMainType, previousLogType)
		initCol()
	})
}

func lotteryRoleTestFixture(t *testing.T, db *gorm.DB, schedule bool, now int64) (*Lottery, *LotteryRound) {
	t.Helper()
	lottery := &Lottery{
		Title:          "Role matrix",
		PrizeName:      "Research award",
		Mode:           LotteryModeOnce,
		Status:         LotteryStatusEnabled,
		WinnerCount:    1,
		PrizePerWinner: 1,
	}
	if schedule {
		lottery.Mode = LotteryModeScheduled
		lottery.ScheduleWeekdays = "0,1,2,3,4,5,6"
		lottery.ScheduleStartTime = "00:01"
		lottery.ScheduleEndTime = "00:02"
		lottery.ScheduleDrawTime = "00:03"
	}
	require.NoError(t, db.Create(lottery).Error)
	round := &LotteryRound{
		LotteryId:         lottery.Id,
		RoundKey:          "initial",
		Status:            LotteryRoundStatusPending,
		RegistrationStart: now - 60,
		RegistrationEnd:   now + 3600,
		DrawTime:          now + 7200,
	}
	require.NoError(t, db.Create(round).Error)
	return lottery, round
}

func TestLotteryReadEndpointsAreReadOnlyAcrossNodeRoles(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, logDB := openLotteryRoleMatrixDatabases(t, engine)
			withLotteryRoleMatrixState(t, engine, db, logDB, true)
			now := common.GetTimestamp()
			lottery, round := lotteryRoleTestFixture(t, db, true, now)
			require.NoError(t, db.Model(round).Updates(map[string]interface{}{"registration_start": now - 3600, "registration_end": now - 120, "draw_time": now - 60}).Error)
			insertLotteryUser(t, 971001)
			require.NoError(t, db.Create(&LotteryEntry{LotteryId: lottery.Id, RoundId: round.Id, UserId: 971001, Username: "lottery_user_971001"}).Error)
			require.NoError(t, db.Create(&LotteryPrize{LotteryId: lottery.Id, PrizeName: lottery.PrizeName, Code: "read-only-code", Status: "available"}).Error)
			// A scheduled activity with no rounds must also stay untouched by reads.
			emptyLottery := *lottery
			emptyLottery.Id = 0
			require.NoError(t, db.Create(&emptyLottery).Error)
			var beforeRounds []LotteryRound
			var beforeEntries []LotteryEntry
			var beforePrizes []LotteryPrize
			require.NoError(t, db.Order("id").Find(&beforeRounds).Error)
			require.NoError(t, db.Order("id").Find(&beforeEntries).Error)
			require.NoError(t, db.Order("id").Find(&beforePrizes).Error)

			for _, master := range []bool{true, false} {
				common.IsMasterNode = master
				_, err := GetPublicLotteries(0, LotteryListFilter{})
				require.NoError(t, err)
				_, _, err = ListAdminLotteries(&common.PageInfo{Page: 1, PageSize: 20}, LotteryListFilter{})
				require.NoError(t, err)
				for _, id := range []int{lottery.Id, emptyLottery.Id} {
					_, err = GetPublicLottery(id, 0)
					require.NoError(t, err)
					_, err = GetAdminLottery(id)
					require.NoError(t, err)
					_, _, err = ListAdminLotteryRounds(id, &common.PageInfo{Page: 1, PageSize: 20}, LotteryRoundListFilter{})
					require.NoError(t, err)
				}
			}

			var afterRounds []LotteryRound
			var afterEntries []LotteryEntry
			var afterPrizes []LotteryPrize
			require.NoError(t, db.Order("id").Find(&afterRounds).Error)
			require.NoError(t, db.Order("id").Find(&afterEntries).Error)
			require.NoError(t, db.Order("id").Find(&afterPrizes).Error)
			assert.Equal(t, beforeRounds, afterRounds, "reads must not open, draw, or create rounds")
			assert.Equal(t, beforeEntries, afterEntries, "reads must not select winners")
			assert.Equal(t, beforePrizes, afterPrizes, "reads must not assign prizes")
			var logs int64
			require.NoError(t, logDB.Model(&Log{}).Count(&logs).Error)
			assert.Zero(t, logs)
		})
	}
}

func TestLotteryPendingRoundProjectionAndSlaveJoinMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, logDB := openLotteryRoleMatrixDatabases(t, engine)
			withLotteryRoleMatrixState(t, engine, db, logDB, false)
			now := common.GetTimestamp()
			insertLotteryUser(t, 971002)
			var openLotteryID, openRoundID int
			expectedStatuses := make(map[int]string)
			for _, window := range []struct {
				name  string
				start int64
				end   int64
				want  string
			}{
				{name: "open", start: now - 3600, end: now + 3600, want: LotteryRoundStatusOpen},
				{name: "future", start: now + 3600, end: now + 7200, want: LotteryRoundStatusPending},
				{name: "expired", start: now - 7200, end: now - 3600, want: LotteryRoundStatusPending},
			} {
				lottery, round := lotteryRoleTestFixture(t, db, false, now)
				require.NoError(t, db.Model(round).Updates(map[string]interface{}{"registration_start": window.start, "registration_end": window.end}).Error)
				expectedStatuses[lottery.Id] = window.want
				publicView, err := GetPublicLottery(lottery.Id, 971002)
				require.NoError(t, err)
				require.NotNil(t, publicView.Round)
				assert.Equal(t, window.want, publicView.Round.Status, window.name)
				adminView, err := GetAdminLottery(lottery.Id)
				require.NoError(t, err)
				require.NotNil(t, adminView.Round)
				assert.Equal(t, window.want, adminView.Round.Status, window.name)
				require.Len(t, adminView.Rounds, 1)
				assert.Equal(t, window.want, adminView.Rounds[0].Round.Status, window.name)
				rounds, total, err := ListAdminLotteryRounds(lottery.Id, &common.PageInfo{Page: 1, PageSize: 20}, LotteryRoundListFilter{})
				require.NoError(t, err)
				assert.EqualValues(t, 1, total)
				require.Len(t, rounds, 1)
				assert.Equal(t, window.want, rounds[0].Round.Status, window.name)
				if window.name == "open" {
					openLotteryID, openRoundID = lottery.Id, round.Id
				} else {
					assert.ErrorIs(t, JoinLotteryRound(lottery.Id, 971002), ErrLotteryNotOpen, window.name)
				}
			}
			publicList, err := GetPublicLotteries(971002, LotteryListFilter{})
			require.NoError(t, err)
			require.Len(t, publicList, len(expectedStatuses))
			for _, view := range publicList {
				require.NotNil(t, view.Round)
				assert.Equal(t, expectedStatuses[view.Id], view.Round.Status)
			}
			adminList, total, err := ListAdminLotteries(&common.PageInfo{Page: 1, PageSize: 20}, LotteryListFilter{})
			require.NoError(t, err)
			assert.EqualValues(t, len(expectedStatuses), total)
			require.Len(t, adminList, len(expectedStatuses))
			for _, view := range adminList {
				require.NotNil(t, view.Round)
				assert.Equal(t, expectedStatuses[view.Id], view.Round.Status)
				require.Len(t, view.Rounds, 1)
				assert.Equal(t, expectedStatuses[view.Id], view.Rounds[0].Round.Status)
			}
			var storedRounds []LotteryRound
			require.NoError(t, db.Find(&storedRounds).Error)
			require.Len(t, storedRounds, len(expectedStatuses))
			for _, round := range storedRounds {
				assert.Equal(t, LotteryRoundStatusPending, round.Status, "read projections must not persist a status transition")
			}
			require.NoError(t, JoinLotteryRound(openLotteryID, 971002))
			var stored LotteryRound
			require.NoError(t, db.First(&stored, openRoundID).Error)
			assert.Equal(t, LotteryRoundStatusPending, stored.Status, "joining on a slave must not rewrite shared round status")
			var entries int64
			require.NoError(t, db.Model(&LotteryEntry{}).Where("round_id = ?", openRoundID).Count(&entries).Error)
			assert.EqualValues(t, 1, entries)
			assert.ErrorIs(t, JoinLotteryRound(openLotteryID, 971002), ErrLotteryAlreadyJoined)
		})
	}
}

func TestLotteryMaintenanceRunsOnlyOnMasterAndIsIdempotent(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db, logDB := openLotteryRoleMatrixDatabases(t, engine)
			withLotteryRoleMatrixState(t, engine, db, logDB, false)
			now := common.GetTimestamp()
			lottery, round := lotteryRoleTestFixture(t, db, true, now)
			_, registrationRound := lotteryRoleTestFixture(t, db, false, now)
			insertLotteryUser(t, 971003)
			require.NoError(t, db.Model(round).Updates(map[string]interface{}{"registration_start": now - 3600, "registration_end": now - 120, "draw_time": now - 60}).Error)
			require.NoError(t, db.Create(&LotteryEntry{LotteryId: lottery.Id, RoundId: round.Id, UserId: 971003, Username: "lottery_user_971003"}).Error)
			require.NoError(t, db.Create(&LotteryPrize{LotteryId: lottery.Id, PrizeName: lottery.PrizeName, Code: "draw-code", Status: "available"}).Error)
			var beforeRounds []LotteryRound
			require.NoError(t, db.Order("id").Find(&beforeRounds).Error)

			require.NoError(t, RefreshLotteryRounds())
			var slaveRounds []LotteryRound
			require.NoError(t, db.Order("id").Find(&slaveRounds).Error)
			assert.Equal(t, beforeRounds, slaveRounds, "slave maintenance must not draw or change registration status")
			var prizes int64
			require.NoError(t, db.Model(&LotteryPrize{}).Where("status = ?", "assigned").Count(&prizes).Error)
			assert.Zero(t, prizes)

			common.IsMasterNode = true
			require.NoError(t, RefreshLotteryRounds())
			require.NoError(t, RefreshLotteryRounds())
			var finished LotteryRound
			require.NoError(t, db.First(&finished, round.Id).Error)
			assert.Equal(t, LotteryRoundStatusFinished, finished.Status)
			assert.Positive(t, finished.DrawnAt)
			var registered LotteryRound
			require.NoError(t, db.First(&registered, registrationRound.Id).Error)
			assert.Equal(t, LotteryRoundStatusOpen, registered.Status)
			var winner LotteryEntry
			require.NoError(t, db.Where("round_id = ?", round.Id).First(&winner).Error)
			assert.True(t, winner.IsWinner)
			assert.Positive(t, winner.WonAt)
			var assigned []LotteryPrize
			require.NoError(t, db.Where("status = ?", "assigned").Find(&assigned).Error)
			require.Len(t, assigned, 1)
			assert.Equal(t, round.Id, assigned[0].RoundId)
			assert.Equal(t, 971003, assigned[0].WinnerUserId)
			var rounds int64
			require.NoError(t, db.Model(&LotteryRound{}).Where("lottery_id = ?", lottery.Id).Count(&rounds).Error)
			assert.EqualValues(t, 2, rounds, "repeated maintenance must create exactly one next scheduled round")
			var logs int64
			require.NoError(t, logDB.Model(&Log{}).Where("user_id = ?", 971003).Count(&logs).Error)
			assert.EqualValues(t, 1, logs, "repeated maintenance must not emit duplicate winner logs")
		})
	}
}
