package common

import "sync/atomic"

const UpstreamRiskRecordingOption = "UpstreamRiskRecordingEnabled"

var upstreamRiskRecording atomic.Bool

func IsUpstreamRiskRecordingEnabled() bool { return upstreamRiskRecording.Load() }

func SetUpstreamRiskRecordingEnabled(enabled bool) { upstreamRiskRecording.Store(enabled) }
