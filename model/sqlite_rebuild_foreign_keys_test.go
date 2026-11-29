package model

import (
	"path/filepath"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func openSQLiteRebuildDatabase(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "previous.db")+"?_pragma=foreign_keys(1)"), &gorm.Config{})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	pool.SetMaxOpenConns(1)
	previous := DB
	DB = db
	t.Cleanup(func() {
		DB = previous
		assert.NoError(t, pool.Close())
	})
	var enabled int
	require.NoError(t, db.Raw("PRAGMA foreign_keys").Scan(&enabled).Error)
	require.Equal(t, 1, enabled)
	return db
}

func TestSQLiteRebuildPreservesReferencingRows(t *testing.T) {
	for _, action := range []string{"NO ACTION", "CASCADE"} {
		t.Run(action, func(t *testing.T) {
			db := openSQLiteRebuildDatabase(t)
			require.NoError(t, db.Exec("CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, pdf_path TEXT, title TEXT NOT NULL)").Error)
			require.NoError(t, db.Exec("CREATE UNIQUE INDEX invoice_title_idx ON invoices(title)").Error)
			require.NoError(t, db.Exec("CREATE TABLE items (invoice_id INTEGER REFERENCES invoices(id) ON DELETE "+action+", amount INTEGER NOT NULL)").Error)
			require.NoError(t, db.Exec("INSERT INTO invoices VALUES (1, 'old.pdf', 'first'), (17, '', 'removed')").Error)
			require.NoError(t, db.Exec("DELETE FROM invoices WHERE id = 17").Error)
			require.NoError(t, db.Exec("INSERT INTO items VALUES (1, 3500)").Error)

			require.NoError(t, dropSQLiteColumn("invoices", "pdf_path"))
			var amount, nextID int
			require.NoError(t, db.Raw("SELECT SUM(amount) FROM items JOIN invoices ON invoices.id=items.invoice_id WHERE invoices.title='first'").Row().Scan(&amount))
			assert.Equal(t, 3500, amount)
			assert.Error(t, db.Exec("INSERT INTO items VALUES (2, 5)").Error, "foreign key enforcement restored")
			assert.Error(t, db.Exec("INSERT INTO invoices(title) VALUES ('first')").Error, "unique constraint preserved")
			require.NoError(t, db.Exec("INSERT INTO invoices(title) VALUES ('new')").Error)
			require.NoError(t, db.Raw("SELECT id FROM invoices WHERE title='new'").Row().Scan(&nextID))
			assert.Equal(t, 18, nextID)
		})
	}
}

func TestSQLiteRebuildRollsBackIncompatibleForeignKey(t *testing.T) {
	db := openSQLiteRebuildDatabase(t)
	require.NoError(t, db.Exec("CREATE TABLE invoices (id INTEGER PRIMARY KEY, pdf_path TEXT UNIQUE)").Error)
	require.NoError(t, db.Exec("CREATE TABLE files (path TEXT REFERENCES invoices(pdf_path) ON DELETE CASCADE)").Error)
	require.NoError(t, db.Exec("INSERT INTO invoices VALUES (1, 'old.pdf')").Error)
	require.NoError(t, db.Exec("INSERT INTO files VALUES ('old.pdf')").Error)

	require.Error(t, dropSQLiteColumn("invoices", "pdf_path"))
	var path string
	require.NoError(t, db.Raw("SELECT files.path FROM files JOIN invoices ON files.path=invoices.pdf_path").Row().Scan(&path))
	assert.Equal(t, "old.pdf", path)
	assert.Error(t, db.Exec("INSERT INTO files VALUES ('missing.pdf')").Error, "foreign key enforcement restored after rollback")
}
