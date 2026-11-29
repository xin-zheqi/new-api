package service

import (
	"context"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestContentAuditRetentionSkipsSlave(t *testing.T) {
	previousMaster, previousDB := common.IsMasterNode, model.DB
	common.IsMasterNode, model.DB = false, nil
	t.Cleanup(func() { common.IsMasterNode, model.DB = previousMaster, previousDB })

	// No database dependency or long-lived cleanup worker is needed on slaves.
	require.NotPanics(t, func() { RunContentAuditRetention(context.Background()) })
}
