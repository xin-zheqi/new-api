package model

import (
	"context"
	"errors"
	"strings"
)

type WorkspaceSubscription struct {
	Id            int    `json:"id"`
	PlanId        int    `json:"plan_id"`
	Title         string `json:"title"`
	AmountTotal   int64  `json:"amount_total"`
	AmountUsed    int64  `json:"amount_used"`
	EndTime       int64  `json:"end_time"`
	NextResetTime int64  `json:"next_reset_time"`
}

type WorkspaceSubscriptions struct {
	Total int64                   `json:"total"`
	Items []WorkspaceSubscription `json:"items"`
}

type WorkspaceTicket struct {
	Id            int    `json:"id"`
	Title         string `json:"title"`
	Status        string `json:"status"`
	LastMessageAt int64  `json:"last_message_at"`
}

type UserWorkspace struct {
	Subscriptions WorkspaceSubscriptions `json:"subscriptions"`
	Ticket        *WorkspaceTicket       `json:"ticket"`
}

// GetUserWorkspace reads only the user's current resources. The supplied time
// gives the count and limited list the same expiration boundary. Active plans
// include exhausted allowances; this summary never resets or reserves quota.
func GetUserWorkspace(ctx context.Context, userId int, now int64) (*UserWorkspace, error) {
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	if DB == nil {
		return nil, errors.New("workspace database is unavailable")
	}
	result := &UserWorkspace{
		Subscriptions: WorkspaceSubscriptions{Items: []WorkspaceSubscription{}},
	}
	query := DB.WithContext(ctx).Model(&UserSubscription{}).
		Where("user_id = ? AND status = ? AND end_time > ?", userId, "active", now)
	if err := query.Count(&result.Subscriptions.Total).Error; err != nil {
		return nil, err
	}
	if result.Subscriptions.Total > 0 {
		var subscriptions []UserSubscription
		if err := query.Select("id", "plan_id", "plan_title_snapshot", "amount_total", "amount_used", "end_time", "next_reset_time").
			Order("end_time ASC, id ASC").Limit(3).Find(&subscriptions).Error; err != nil {
			return nil, err
		}
		missingPlanIDs := make([]int, 0, len(subscriptions))
		for _, subscription := range subscriptions {
			item := WorkspaceSubscription{
				Id: subscription.Id, PlanId: subscription.PlanId,
				Title:       strings.TrimSpace(subscription.PlanTitleSnapshot),
				AmountTotal: subscription.AmountTotal, AmountUsed: subscription.AmountUsed,
				EndTime: subscription.EndTime, NextResetTime: subscription.NextResetTime,
			}
			result.Subscriptions.Items = append(result.Subscriptions.Items, item)
			if item.Title == "" && item.PlanId > 0 {
				missingPlanIDs = append(missingPlanIDs, item.PlanId)
			}
		}
		// Resolve legacy titles in one bounded query, without loading the plan
		// catalog or fetching a plan for each subscription.
		if len(missingPlanIDs) > 0 {
			var plans []SubscriptionPlan
			if err := DB.WithContext(ctx).Select("id", "title").Where("id IN ?", missingPlanIDs).Find(&plans).Error; err != nil {
				return nil, err
			}
			titles := make(map[int]string, len(plans))
			for _, plan := range plans {
				titles[plan.Id] = plan.Title
			}
			for index := range result.Subscriptions.Items {
				item := &result.Subscriptions.Items[index]
				if item.Title == "" {
					item.Title = titles[item.PlanId]
				}
			}
		}
	}
	var ticket WorkspaceTicket
	ticketQuery := DB.WithContext(ctx).Model(&Ticket{}).
		Select("id", "title", "status", "last_message_at").
		Where("user_id = ? AND active_slot = ?", userId, 1).Limit(1).Find(&ticket)
	if ticketQuery.Error != nil {
		return nil, ticketQuery.Error
	}
	if ticketQuery.RowsAffected > 0 {
		result.Ticket = &ticket
	}
	return result, nil
}
