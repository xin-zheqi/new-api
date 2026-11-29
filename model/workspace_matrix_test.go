package model

import (
	"context"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The workbench reads existing account resources without resetting quotas,
// changing ticket state, or loading a user's entire subscription history.
func TestUserWorkspaceDatabaseMatrix(t *testing.T) {
	for _, engine := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(engine, func(t *testing.T) {
			db := openBlobUpgradeDatabase(t, engine)
			ownedTables := []any{&TicketMessage{}, &Ticket{}, &UserSubscription{}, &SubscriptionPlan{}}
			for _, table := range ownedTables {
				require.False(t, db.Migrator().HasTable(table), "requires an empty, dedicated workspace test database")
			}
			t.Cleanup(func() {
				for _, table := range ownedTables {
					assert.NoError(t, db.Migrator().DropTable(table))
				}
			})
			require.NoError(t, db.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}, &Ticket{}, &TicketMessage{}))
			require.NoError(t, db.Migrator().CreateIndex(&ticketActiveSlotIndex{}, ticketActiveSlotIndexName))

			const now int64 = 1800000000
			const userID = 41
			const otherUserID = 42
			plans := []SubscriptionPlan{
				{Title: "Renamed teaching plan", StripePriceId: "private-payment-product"},
				{Title: "Retired research plan"},
			}
			for i := range plans {
				require.NoError(t, db.Create(&plans[i]).Error)
			}
			// A purchased plan's name remains meaningful after sales are disabled.
			require.NoError(t, db.Model(&plans[1]).Update("enabled", false).Error)
			subscriptions := []UserSubscription{
				{UserId: userID, PlanId: plans[0].Id, PlanTitleSnapshot: "Original teaching plan", AmountTotal: 2000, AmountUsed: 750, Status: "active", EndTime: now + 10, NextResetTime: now - 60, PaidCurrency: "USD", PaidAmountMicros: 12500000, UpgradeGroup: "private-upgrade-group"},
				{UserId: userID, PlanId: plans[1].Id, AmountTotal: 1000, AmountUsed: 0, Status: "active", EndTime: now + 20, NextResetTime: now + 5},
				{UserId: userID, PlanId: plans[1].Id + 100, AmountTotal: 0, AmountUsed: 300, Status: "active", EndTime: now + 20},
				{UserId: userID, PlanId: plans[0].Id, AmountTotal: 100, AmountUsed: 100, Status: "active", EndTime: now + 25},
				{UserId: userID, PlanId: plans[0].Id, AmountTotal: 500, AmountUsed: 50, Status: "active", EndTime: now + 30},
				{UserId: userID, PlanId: plans[0].Id, Status: "active", EndTime: now},
				{UserId: userID, PlanId: plans[0].Id, Status: "active", EndTime: now - 1},
				{UserId: userID, PlanId: plans[0].Id, Status: "active", EndTime: 0},
				{UserId: userID, PlanId: plans[0].Id, Status: "cancelled", EndTime: now + 1},
				{UserId: userID, PlanId: plans[0].Id, Status: "expired", EndTime: now + 1},
				{UserId: otherUserID, PlanId: plans[0].Id, PlanTitleSnapshot: "Other user's subscription", Status: "active", EndTime: now + 1},
			}
			for i := range subscriptions {
				require.NoError(t, db.Create(&subscriptions[i]).Error)
			}
			activeSlot := 1
			tickets := []Ticket{
				{UserId: userID, Title: "Please provide a request ID", Status: TicketStatusWaitingUser, ActiveSlot: &activeSlot, LastMessageAt: now - 10, MessageCount: 2},
				{UserId: userID, Title: "More recently closed ticket", Status: TicketStatusClosed, LastMessageAt: now, MessageCount: 1, ClosedAt: now},
				{UserId: otherUserID, Title: "Other user's active ticket", Status: TicketStatusWaitingAdmin, ActiveSlot: &activeSlot, LastMessageAt: now + 10, MessageCount: 1},
			}
			for i := range tickets {
				require.NoError(t, db.Create(&tickets[i]).Error)
			}
			message := TicketMessage{TicketId: tickets[0].Id, SenderId: userID, SenderRole: TicketSenderUser, Content: "private-request-body-not-for-workbench", CreatedAt: now - 10}
			require.NoError(t, db.Create(&message).Error)

			var beforeSubscriptions []UserSubscription
			var beforePlans []SubscriptionPlan
			var beforeTickets []Ticket
			var beforeMessages []TicketMessage
			require.NoError(t, db.Order("id ASC").Find(&beforeSubscriptions).Error)
			require.NoError(t, db.Order("id ASC").Find(&beforePlans).Error)
			require.NoError(t, db.Order("id ASC").Find(&beforeTickets).Error)
			require.NoError(t, db.Order("id ASC").Find(&beforeMessages).Error)

			t.Run("bounded_owned_resources_and_title_fallback", func(t *testing.T) {
				result, err := GetUserWorkspace(context.Background(), userID, now)
				require.NoError(t, err)
				require.NotNil(t, result)
				assert.EqualValues(t, 5, result.Subscriptions.Total, "count includes exhausted but unexpired subscriptions, not historical or another user's rows")
				require.Len(t, result.Subscriptions.Items, 3)
				for i, item := range result.Subscriptions.Items {
					assert.Equal(t, subscriptions[i].Id, item.Id, "soonest expiry first, then stable ID order")
					assert.Equal(t, subscriptions[i].PlanId, item.PlanId)
					assert.Equal(t, subscriptions[i].AmountTotal, item.AmountTotal)
					assert.Equal(t, subscriptions[i].AmountUsed, item.AmountUsed)
					assert.Equal(t, subscriptions[i].EndTime, item.EndTime)
					assert.Equal(t, subscriptions[i].NextResetTime, item.NextResetTime)
				}
				assert.Equal(t, "Original teaching plan", result.Subscriptions.Items[0].Title)
				assert.Equal(t, "Retired research plan", result.Subscriptions.Items[1].Title)
				assert.Empty(t, result.Subscriptions.Items[2].Title, "missing historical plan uses the UI fallback instead of failing the summary")
				require.NotNil(t, result.Ticket)
				assert.Equal(t, tickets[0].Id, result.Ticket.Id)
				assert.Equal(t, tickets[0].Title, result.Ticket.Title)
				assert.Equal(t, TicketStatusWaitingUser, result.Ticket.Status)
				assert.Equal(t, tickets[0].LastMessageAt, result.Ticket.LastMessageAt)
				encoded, err := common.Marshal(result)
				require.NoError(t, err)
				assert.NotContains(t, string(encoded), message.Content)
				assert.NotContains(t, string(encoded), "private-payment-product")
				assert.NotContains(t, string(encoded), "private-upgrade-group")
				assert.NotContains(t, string(encoded), "Other user's")
			})

			t.Run("other_account_isolated", func(t *testing.T) {
				result, err := GetUserWorkspace(context.Background(), otherUserID, now)
				require.NoError(t, err)
				assert.EqualValues(t, 1, result.Subscriptions.Total)
				require.Len(t, result.Subscriptions.Items, 1)
				assert.Equal(t, subscriptions[10].Id, result.Subscriptions.Items[0].Id)
				require.NotNil(t, result.Ticket)
				assert.Equal(t, tickets[2].Id, result.Ticket.Id)
				assert.Equal(t, TicketStatusWaitingAdmin, result.Ticket.Status)
			})

			t.Run("empty_account_has_no_resources", func(t *testing.T) {
				result, err := GetUserWorkspace(context.Background(), otherUserID+1, now)
				require.NoError(t, err)
				assert.Zero(t, result.Subscriptions.Total)
				assert.Empty(t, result.Subscriptions.Items)
				assert.Nil(t, result.Ticket)
			})

			var afterSubscriptions []UserSubscription
			var afterPlans []SubscriptionPlan
			var afterTickets []Ticket
			var afterMessages []TicketMessage
			require.NoError(t, db.Order("id ASC").Find(&afterSubscriptions).Error)
			require.NoError(t, db.Order("id ASC").Find(&afterPlans).Error)
			require.NoError(t, db.Order("id ASC").Find(&afterTickets).Error)
			require.NoError(t, db.Order("id ASC").Find(&afterMessages).Error)
			assert.Equal(t, beforeSubscriptions, afterSubscriptions, "viewing the workbench must not reset quota or expire/modify subscriptions")
			assert.Equal(t, beforePlans, afterPlans)
			assert.Equal(t, beforeTickets, afterTickets, "viewing the workbench must not change ticket status or timestamps")
			assert.Equal(t, beforeMessages, afterMessages)
		})
	}
}
