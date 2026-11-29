package controller

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestValidateInvoicePDFRejectsIncompleteAndActiveContent(t *testing.T) {
	validPDFs := [][]byte{
		[]byte("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"),
		[]byte("%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /Filter /FlateDecode >>\nstream\nopaque\nendstream\n%%EOF\n"),
	}
	for _, data := range validPDFs {
		require.NoError(t, validateInvoicePDF(data))
	}

	tests := []struct {
		name string
		data []byte
	}{
		{name: "wrong header", data: []byte("not-a-pdf-document%%EOF")},
		{name: "missing EOF", data: []byte("%PDF-1.4\n1 0 obj\n<<>>\nendobj")},
		{name: "javascript", data: []byte("%PDF-1.4\n/OpenAction<</JavaScript(alert)>>\n%%EOF")},
		{name: "escaped javascript name", data: []byte("%PDF-1.4\n/Open#41ction<</Java#53cript(alert)>>\n%%EOF")},
		{name: "additional action", data: []byte("%PDF-1.4\n/AA<</O 1 0 R>>\n%%EOF")},
		{name: "embedded file", data: []byte("%PDF-1.4\n/Type /EmbeddedFile\n%%EOF")},
		{name: "encrypted objects", data: []byte("%PDF-1.7\ntrailer <</Encrypt 4 0 R>>\n%%EOF")},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			require.Error(t, validateInvoicePDF(test.data))
		})
	}
}

func TestServeInvoicePDFFromStoredBlob(t *testing.T) {
	gin.SetMode(gin.TestMode)
	originalDB := model.DB
	t.Cleanup(func() { model.DB = originalDB })
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "invoice-pdf.db")), &gorm.Config{})
	require.NoError(t, err)
	model.DB = db
	require.NoError(t, db.AutoMigrate(&model.StoredBlob{}))

	data := []byte("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
	blob, err := model.CreateStoredBlob(db, "invoice_pdf", "application/pdf", data)
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/user/invoice/1/download", nil)
	serveInvoicePDF(context, &model.InvoiceApplication{Id: 1, PDFBlobID: blob.ID, PDFName: `unsafe"name.pdf`})

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, data, recorder.Body.Bytes())
	assert.Equal(t, "nosniff", recorder.Header().Get("X-Content-Type-Options"))
	assert.Equal(t, "sandbox", recorder.Header().Get("Content-Security-Policy"))
	assert.Equal(t, "same-origin", recorder.Header().Get("Cross-Origin-Resource-Policy"))
	assert.Equal(t, "private, no-store", recorder.Header().Get("Cache-Control"))
	assert.Equal(t, "application/pdf", recorder.Header().Get("Content-Type"))
	assert.Contains(t, recorder.Header().Get("Content-Disposition"), "attachment")
	assert.NotContains(t, recorder.Header().Get("Content-Disposition"), "unsafe")
}

func TestServeInvoicePDFRejectsMissingStoredBlob(t *testing.T) {
	gin.SetMode(gin.TestMode)
	originalDB := model.DB
	t.Cleanup(func() { model.DB = originalDB })
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "invoice-pdf.db")), &gorm.Config{})
	require.NoError(t, err)
	model.DB = db
	require.NoError(t, db.AutoMigrate(&model.StoredBlob{}))

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/user/invoice/1/download", nil)
	serveInvoicePDF(context, &model.InvoiceApplication{Id: 1, PDFBlobID: "missing", PDFName: "invoice.pdf"})
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}
