package openai

import (
	"sync"

	"github.com/QuantumNous/new-api/common"
)

// Realtime errors identify the rejected client event through error.event_id.
// Keep only a bounded set of in-flight events; never attach an unrelated audio
// frame or the latest response.create merely because it arrived most recently.
type realtimeRiskRequests struct {
	mu      sync.Mutex
	pending map[string][]byte
	order   []string
	bytes   int
}

const realtimeRiskMaxPendingBytes = 2 << 20
const realtimeRiskMaxPendingEvents = 128

func (requests *realtimeRiskRequests) clear() {
	requests.mu.Lock()
	defer requests.mu.Unlock()
	requests.pending = nil
	requests.order = nil
	requests.bytes = 0
}

func (requests *realtimeRiskRequests) add(eventID string, message []byte) {
	if eventID == "" || len(message) > realtimeRiskMaxPendingBytes {
		return
	}
	requests.mu.Lock()
	defer requests.mu.Unlock()
	if requests.pending == nil {
		requests.pending = make(map[string][]byte)
	}
	if _, exists := requests.pending[eventID]; exists {
		// Reused IDs cannot identify which frame the provider rejected.
		requests.bytes -= len(requests.pending[eventID])
		requests.pending[eventID] = nil
		return
	}
	for len(requests.order) >= realtimeRiskMaxPendingEvents || requests.bytes+len(message) > realtimeRiskMaxPendingBytes {
		oldest := requests.order[0]
		requests.order = requests.order[1:]
		requests.bytes -= len(requests.pending[oldest])
		delete(requests.pending, oldest)
	}
	requests.pending[eventID] = append([]byte(nil), message...)
	requests.order = append(requests.order, eventID)
	requests.bytes += len(message)
}

func (requests *realtimeRiskRequests) takeRejected(message []byte) []byte {
	var event struct {
		Type  string `json:"type"`
		Error *struct {
			EventID string `json:"event_id"`
		} `json:"error"`
	}
	if common.Unmarshal(message, &event) != nil || event.Type != "error" || event.Error == nil || event.Error.EventID == "" {
		return nil
	}
	requests.mu.Lock()
	defer requests.mu.Unlock()
	request := requests.pending[event.Error.EventID]
	delete(requests.pending, event.Error.EventID)
	requests.bytes -= len(request)
	for index, id := range requests.order {
		if id == event.Error.EventID {
			requests.order = append(requests.order[:index], requests.order[index+1:]...)
			break
		}
	}
	return request
}
