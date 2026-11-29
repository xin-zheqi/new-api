package common

import "sync/atomic"

const InvitationRewardOption = "InvitationRewardEnabled"

// Keep rewards enabled for installations that predate the setting. An atomic
// flag allows option refreshes while registration requests are in flight.
var invitationRewardDisabled atomic.Bool

func IsInvitationRewardEnabled() bool { return !invitationRewardDisabled.Load() }

func SetInvitationRewardEnabled(enabled bool) { invitationRewardDisabled.Store(!enabled) }
