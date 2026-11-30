package model

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
)

// removePostgresRedundantIndexes removes only released, ordinary single-column
// indexes with a complete equivalent unique B-tree. This maintenance does not
// change other dialects. Unique constraints provide fresh-schema lookup coverage
// on every engine. Optional maintenance must never prevent application startup.
func removePostgresRedundantIndexes(db *gorm.DB) error {
	if db == nil || db.Dialector.Name() != "postgres" {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	var oldLockTimeout, oldStatementTimeout string
	if err := conn.QueryRowContext(ctx, "SELECT current_setting('lock_timeout'), current_setting('statement_timeout')").Scan(&oldLockTimeout, &oldStatementTimeout); err != nil {
		return err
	}
	// The dedicated connection keeps session settings out of normal requests.
	// Concurrent removal avoids blocking table writes while old scans finish.
	defer func() {
		resetCtx, resetCancel := context.WithTimeout(context.Background(), time.Second)
		defer resetCancel()
		if _, err := conn.ExecContext(resetCtx, "SELECT set_config('lock_timeout', $1, false), set_config('statement_timeout', $2, false)", oldLockTimeout, oldStatementTimeout); err != nil {
			// Never return a session with maintenance timeouts to the request pool.
			_ = conn.Raw(func(interface{}) error { return driver.ErrBadConn })
		}
	}()
	if _, err := conn.ExecContext(ctx, "SELECT set_config('lock_timeout', '500ms', false), set_config('statement_timeout', '3s', false)"); err != nil {
		return err
	}

	for _, candidate := range []struct{ table, column, ordinary, unique string }{
		{"users", "username", "idx_users_username", "uni_users_username"},
		{"top_ups", "trade_no", "idx_top_ups_trade_no", "uni_top_ups_trade_no"},
		{"subscription_orders", "trade_no", "idx_subscription_orders_trade_no", "uni_subscription_orders_trade_no"},
		{"two_fas", "user_id", "idx_two_fas_user_id", "uni_two_fas_user_id"},
	} {
		var namespace, name string
		err := conn.QueryRowContext(ctx, `SELECT ns.nspname, ordinary.relname
			FROM pg_class tbl
			JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
			JOIN pg_index old ON old.indrelid = tbl.oid
			JOIN pg_class ordinary ON ordinary.oid = old.indexrelid
			JOIN pg_am am ON am.oid = ordinary.relam
			JOIN pg_attribute col ON col.attrelid = tbl.oid AND col.attnum = old.indkey[0]
			JOIN pg_index keep ON keep.indrelid = tbl.oid
			JOIN pg_class replacement ON replacement.oid = keep.indexrelid
			WHERE tbl.relname = $1 AND pg_table_is_visible(tbl.oid)
			AND tbl.relkind = 'r' AND col.attname = $2 AND ordinary.relname = $3 AND replacement.relname = $4
			AND ordinary.relkind = 'i' AND replacement.relkind = 'i' AND am.amname = 'btree'
			AND ordinary.relam = replacement.relam AND old.indnatts = 1 AND keep.indnatts = 1
			AND old.indkey = keep.indkey AND old.indclass = keep.indclass
			AND old.indcollation = keep.indcollation AND old.indoption = keep.indoption
			AND old.indexprs IS NULL AND old.indpred IS NULL
			AND keep.indexprs IS NULL AND keep.indpred IS NULL
			AND NOT old.indisunique AND NOT old.indisprimary AND NOT old.indisexclusion
			AND NOT old.indisreplident AND NOT old.indisclustered
			AND keep.indisunique AND keep.indisvalid AND keep.indisready AND keep.indislive
			AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = old.indexrelid)
			AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = old.indexrelid)
			AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = old.indexrelid AND d.deptype = 'e')`,
			candidate.table, candidate.column, candidate.ordinary, candidate.unique).Scan(&namespace, &name)
		if err != nil {
			// No match means absent, custom, or insufficiently protected: retain it.
			if err == sql.ErrNoRows {
				continue
			}
			return fmt.Errorf("inspect %s: %w", candidate.ordinary, err)
		}
		qualified := `"` + strings.ReplaceAll(namespace, `"`, `""`) + `"."` + strings.ReplaceAll(name, `"`, `""`) + `"`
		if _, err := conn.ExecContext(ctx, "DROP INDEX CONCURRENTLY IF EXISTS "+qualified); err != nil {
			return fmt.Errorf("remove %s: %w", candidate.ordinary, err)
		}
	}
	return nil
}
