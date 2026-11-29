package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestChannelBalancePollingSkipsSlave(t *testing.T) {
	previousMaster, previousDB := common.IsMasterNode, model.DB
	common.IsMasterNode, model.DB = false, nil
	t.Cleanup(func() { common.IsMasterNode, model.DB = previousMaster, previousDB })

	// A slave exits without opening the database or calling upstream balance
	// endpoints, even when CHANNEL_UPDATE_FREQUENCY would start the loop.
	require.NotPanics(t, func() { AutomaticallyUpdateChannels(0) })
}
