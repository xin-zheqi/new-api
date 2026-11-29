package model

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// normalizedLogTotalTokens is a usage-display value, not a billing multiplier.
// OpenAI prompt tokens already include caches; Anthropic stores ordinary input,
// cache reads and cache writes separately. Explicit normalized input wins over
// both representations so converted requests are never counted twice.
func normalizedLogTotalTokens(prompt, completion int, other string) int64 {
	metadata := struct {
		InputTokensTotal      *int64 `json:"input_tokens_total"`
		UsageSemantic         string `json:"usage_semantic"`
		Claude                bool   `json:"claude"`
		CacheTokens           int64  `json:"cache_tokens"`
		CacheWriteTokens      *int64 `json:"cache_write_tokens"`
		CacheCreationTokens   int64  `json:"cache_creation_tokens"`
		CacheCreationTokens5m int64  `json:"cache_creation_tokens_5m"`
		CacheCreationTokens1h int64  `json:"cache_creation_tokens_1h"`
	}{}
	input := max(int64(prompt), 0)
	output := max(int64(completion), 0)
	if other != "" && common.UnmarshalJsonStr(other, &metadata) == nil {
		if metadata.InputTokensTotal != nil && *metadata.InputTokensTotal >= 0 {
			input = *metadata.InputTokensTotal
		} else if metadata.UsageSemantic == "anthropic" || (metadata.UsageSemantic == "" && metadata.Claude) {
			cacheWrite := max(metadata.CacheCreationTokens, 0)
			if metadata.CacheWriteTokens != nil && *metadata.CacheWriteTokens >= 0 {
				cacheWrite = *metadata.CacheWriteTokens
			} else if metadata.CacheCreationTokens5m > 0 || metadata.CacheCreationTokens1h > 0 {
				cacheWrite = max(cacheWrite, addLogTokenCounts(max(metadata.CacheCreationTokens5m, 0), max(metadata.CacheCreationTokens1h, 0)))
			}
			input = addLogTokenCounts(input, max(metadata.CacheTokens, 0))
			input = addLogTokenCounts(input, cacheWrite)
		}
	}
	return addLogTokenCounts(input, output)
}

func addLogTokenCounts(left, right int64) int64 {
	if right > math.MaxInt64-left {
		return math.MaxInt64
	}
	return left + right
}

// logTotalTokenExpression keeps hot SQL aggregates numeric on transactional
// databases. NULL rows are reported as pending, never as incomplete totals.
// ClickHouse can normalize JSON directly without an expensive table mutation.
func logTotalTokenExpression() string {
	if !common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return "total_tokens"
	}
	cacheWrite := `if(JSONType(other, 'cache_write_tokens') IN ('Int64', 'UInt64') AND JSONExtractInt(other, 'cache_write_tokens') >= 0, JSONExtractInt(other, 'cache_write_tokens'), greatest(greatest(JSONExtractInt(other, 'cache_creation_tokens_5m'), 0) + greatest(JSONExtractInt(other, 'cache_creation_tokens_1h'), 0), greatest(JSONExtractInt(other, 'cache_creation_tokens'), 0)))`
	claude := `(JSONExtractString(other, 'usage_semantic') = 'anthropic' OR (JSONExtractString(other, 'usage_semantic') = '' AND JSONExtractBool(other, 'claude')))`
	return `greatest(toInt64(completion_tokens), 0) + if(JSONType(other, 'input_tokens_total') IN ('Int64', 'UInt64') AND JSONExtractInt(other, 'input_tokens_total') >= 0, JSONExtractInt(other, 'input_tokens_total'), greatest(toInt64(prompt_tokens), 0) + if(` + claude + `, greatest(JSONExtractInt(other, 'cache_tokens'), 0) + ` + cacheWrite + `, 0))`
}

// RunLogTotalTokenBackfill only runs on masters. NULL itself is the durable
// work marker; its index permits bounded batches without a separate checkpoint
// table. Late commits from old replicas cannot be skipped by an ID cursor.
func RunLogTotalTokenBackfill(ctx context.Context) {
	if !common.IsMasterNode || common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		return
	}
	delay := time.Second
	for {
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		batchCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		done, err := backfillLogTotalTokensBatch(LOG_DB.WithContext(batchCtx))
		cancel()
		delay = time.Second
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			common.SysError("log token normalization: " + err.Error())
			delay = 30 * time.Second
		} else if done {
			delay = 30 * time.Second
		}
	}
}

func backfillLogTotalTokensBatch(db *gorm.DB) (bool, error) {
	var logs []Log
	// The (total_tokens, id) index locates only unfinished rows. Updated logs
	// are never read again, including after restarts and rolling upgrades.
	if err := db.Model(&Log{}).Select("id, prompt_tokens, completion_tokens, other").
		Where("total_tokens IS NULL").
		Order("id ASC").Limit(200).Find(&logs).Error; err != nil {
		return false, err
	}
	if len(logs) == 0 {
		return true, nil
	}
	var expression strings.Builder
	expression.WriteString("CASE id")
	arguments := make([]any, 0, 2*len(logs))
	ids := make([]int, 0, len(logs))
	for _, log := range logs {
		expression.WriteString(" WHEN ? THEN ?")
		arguments = append(arguments, log.Id, normalizedLogTotalTokens(log.PromptTokens, log.CompletionTokens, log.Other))
		ids = append(ids, log.Id)
	}
	expression.WriteString(" ELSE total_tokens END")
	if err := db.Model(&Log{}).Where("id IN ? AND total_tokens IS NULL", ids).
		UpdateColumn("total_tokens", gorm.Expr(expression.String(), arguments...)).Error; err != nil {
		return false, fmt.Errorf("backfill log token totals: %w", err)
	}
	return false, nil
}
