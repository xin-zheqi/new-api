package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func GetUserWorkspaceActivity(c *gin.Context) {
	now := common.GetTimestamp()
	options := model.WorkspaceActivityOptions{Now: now}
	query := c.Request.URL.Query()
	for name, destination := range map[string]*bool{"logs": &options.Logs, "usage": &options.Usage} {
		values, present := query[name]
		if !present {
			continue
		}
		if len(values) != 1 || values[0] != "true" && values[0] != "false" {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid workspace activity section"})
			return
		}
		*destination = values[0] == "true"
	}
	if !options.Logs && !options.Usage {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "select a workspace activity section"})
		return
	}
	if options.Usage {
		options.StartTimestamp = now - now%86400
		options.EndTimestamp = now
		if values, present := query["range_seconds"]; present {
			_, hasStart := query["start_timestamp"]
			_, hasEnd := query["end_timestamp"]
			if len(values) != 1 || hasStart || hasEnd {
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "select either a usage period or explicit timestamps"})
				return
			}
			duration, err := strconv.ParseInt(values[0], 10, 64)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid workspace usage period"})
				return
			}
			switch duration {
			case 3600, 10800, 18000, 43200, 86400, 259200, 604800, 1296000, 2592000:
				// Use a single server clock for rolling ranges, so clock skew and
				// network latency cannot extend the 30-day limit.
				options.StartTimestamp = now - duration
				// Only the short rolling presets read raw numeric log fields.
				// Today, explicit timestamps and longer periods retain the
				// inexpensive persisted hourly aggregates.
				if duration == 3600 {
					options.UsageBucketSeconds = 300
				} else if duration == 10800 || duration == 18000 {
					options.UsageBucketSeconds = 900
				}
			default:
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid workspace usage period"})
				return
			}
		}
		for name, destination := range map[string]*int64{"start_timestamp": &options.StartTimestamp, "end_timestamp": &options.EndTimestamp} {
			values, present := query[name]
			if !present {
				continue
			}
			if len(values) != 1 {
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid workspace activity timestamp"})
				return
			}
			timestamp, err := strconv.ParseInt(values[0], 10, 64)
			if err != nil || timestamp <= 0 {
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid workspace activity timestamp"})
				return
			}
			*destination = timestamp
		}
		// Reject a wider range before touching either database.
		if options.EndTimestamp < options.StartTimestamp || options.EndTimestamp > now || options.EndTimestamp-options.StartTimestamp > model.WorkspaceUsageMaxRangeSeconds {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "workspace usage range must be at most 30 days and cannot be in the future"})
			return
		}
		if options.UsageBucketSeconds == 0 {
			// Stored statistics use UTC hour starts. An unaligned start
			// includes its entire stored bucket; the current hour may be
			// incomplete because collection is flushed periodically.
			options.StartTimestamp -= options.StartTimestamp % 3600
			options.EndTimestamp -= options.EndTimestamp % 3600
		}
	}
	activity, err := model.GetUserWorkspaceActivity(c.Request.Context(), c.GetInt("id"), options)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, activity)
}
