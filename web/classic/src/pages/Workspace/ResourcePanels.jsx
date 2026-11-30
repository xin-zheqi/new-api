/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Spin } from '@douyinfe/semi-ui';
import { ArrowRight, CheckCircle2, MessageSquare } from 'lucide-react';
import { renderQuota } from '../../helpers/render';

// Shared date formatting for the bounded resource summaries; never mutate a
// resource to "refresh" its state here. Billing and renewals stay server-owned.
export function workspaceDate(timestamp, language) {
  const date = new Date(timestamp * 1000);
  return timestamp > 0 && Number.isFinite(date.getTime())
    ? date.toLocaleDateString(language, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    : '—';
}

export function ResourceFeedback({ state, onRetry }) {
  const { t } = useTranslation();
  if (state.error) {
    return (
      <div className='classic-resource-feedback' role='alert'>
        <span>
          {state.data
            ? t('Unable to refresh resources')
            : t('Unable to load resources')}
        </span>
        <Button onClick={onRetry} disabled={state.loading} theme='borderless'>
          {t('Retry')}
        </Button>
      </div>
    );
  }
  if (state.loading && !state.data) {
    return (
      <div
        className='classic-resource-loading'
        role='status'
        aria-label={t('加载中...')}
      >
        <Spin />
      </div>
    );
  }
  return null;
}

export function SubscriptionPanel({ state, onRetry, to }) {
  const { t, i18n } = useTranslation();
  const now = Math.floor(Date.now() / 1000);
  // No reserved empty card: the account summary keeps the plan discovery link.
  if (state.data?.total === 0 && !state.error) return null;
  return (
    <section
      className='classic-resource-panel classic-workspace-subscriptions'
      data-testid='workspace-subscriptions'
      aria-labelledby='workspace-plans-title'
      aria-busy={state.loading}
    >
      <header className='classic-resource-heading'>
        <h2 id='workspace-plans-title'>
          {t('My subscriptions')}
          {state.data && (
            <span className='classic-resource-count'>{state.data.total}</span>
          )}
        </h2>
        <Link to={to}>
          {t('管理')}
          <ArrowRight size={15} aria-hidden='true' />
        </Link>
      </header>
      <ResourceFeedback state={state} onRetry={onRetry} />
      {state.data && (
        <>
          {state.data.items.length ? (
            <ul className='classic-subscription-list'>
              {state.data.items.map((item) => {
                const remaining = Math.max(
                  0,
                  item.amount_total - item.amount_used,
                );
                const unlimited = item.amount_total <= 0;
                // A due reset may not have been persisted yet. Avoid presenting
                // the previous period's allowance as the current balance.
                const resetPending =
                  !unlimited &&
                  item.next_reset_time > 0 &&
                  item.next_reset_time <= now &&
                  item.end_time > now;
                const percent = unlimited
                  ? 100
                  : Math.min(100, (remaining / item.amount_total) * 100);
                return (
                  <li key={item.id}>
                    <div className='classic-subscription-title'>
                      <h3>
                        {item.title ||
                          t('Subscription #{{id}}', { id: item.id })}
                      </h3>
                      {resetPending ? (
                        <span className='classic-subscription-reset-status'>
                          {t('Allowance reset pending')}
                        </span>
                      ) : (
                        <span
                          className={
                            remaining === 0 && !unlimited
                              ? 'classic-quota-exhausted'
                              : ''
                          }
                        >
                          {unlimited ? t('不限') : renderQuota(remaining)}
                          <span>{t('剩余额度')}</span>
                        </span>
                      )}
                    </div>
                    {!resetPending && (
                      <div className='classic-quota-track' aria-hidden='true'>
                        <span style={{ width: `${percent}%` }} />
                      </div>
                    )}
                    <div className='classic-subscription-dates'>
                      <span>
                        {t('Expires {{date}}', {
                          date: workspaceDate(item.end_time, i18n.language),
                        })}
                      </span>
                      {item.next_reset_time > now &&
                        item.next_reset_time < item.end_time && (
                          <span>
                            {t('Resets {{date}}', {
                              date: workspaceDate(
                                item.next_reset_time,
                                i18n.language,
                              ),
                            })}
                          </span>
                        )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className='classic-resource-empty'>
              <p>{t('No active subscriptions')}</p>
              <Link to={to}>
                {t('Explore plans')}
                <ArrowRight size={16} aria-hidden='true' />
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function TokenPanel({ state, onRetry, to }) {
  const { t, i18n } = useTranslation();
  const now = Math.floor(Date.now() / 1000);
  const periodLabels = {
    day: t('每天'),
    week: t('每周'),
    month: t('每月'),
  };
  const states = {
    1: { label: t('已启用'), tone: 'success' },
    2: { label: t('已禁用'), tone: 'muted' },
    3: { label: t('已过期'), tone: 'warning' },
    4: { label: t('已耗尽'), tone: 'warning' },
  };
  return (
    <section
      className='classic-resource-panel classic-workspace-tokens'
      data-testid='workspace-tokens'
      aria-labelledby='workspace-tokens-title'
      aria-busy={state.loading}
    >
      <header className='classic-resource-heading'>
        <h2 id='workspace-tokens-title'>
          {t('API access tokens')}
          {state.data && (
            <span
              className={`classic-resource-count${
                String(state.data.total).length > 2
                  ? ' classic-resource-count-wide'
                  : ''
              }`}
            >
              {state.data.total}
            </span>
          )}
        </h2>
        <Link to={to}>
          {t('管理')}
          <ArrowRight size={15} aria-hidden='true' />
        </Link>
      </header>
      <ResourceFeedback state={state} onRetry={onRetry} />
      {state.data && (
        <>
          {state.data.items.length ? (
            <div className='classic-token-summary'>
              <table role='table'>
                <thead role='rowgroup'>
                  <tr role='row'>
                    <th scope='col' role='columnheader'>
                      {t('名称')}
                    </th>
                    <th scope='col' role='columnheader'>
                      {t('状态')}
                    </th>
                    <th scope='col' role='columnheader'>
                      {t('已用额度')}
                    </th>
                    <th scope='col' role='columnheader'>
                      {t('剩余额度')}
                    </th>
                    <th scope='col' role='columnheader'>
                      {t('有效期')}
                    </th>
                  </tr>
                </thead>
                <tbody role='rowgroup'>
                  {state.data.items.map((token) => {
                    // Enabled is not a guarantee of available quota. Show the
                    // server's status and expiration, not a computed usable count.
                    const effectiveStatus =
                      token.status === 1 &&
                      token.expired_time !== -1 &&
                      token.expired_time < now
                        ? 3
                        : token.status;
                    const status = states[effectiveStatus] || {
                      label: t('未知'),
                      tone: 'muted',
                    };
                    // Reuse the token list's quota contract. Period usage is
                    // already reset in the API response and is not cumulative;
                    // never confuse a token's limit with the account balance.
                    const periodLabel = periodLabels[token.quota_period];
                    const periodic =
                      Boolean(periodLabel) && token.quota_period_limit > 0;
                    let used = token.used_quota;
                    let remaining = token.remain_quota;
                    if (periodic) {
                      used = Number.isFinite(token.quota_period_used)
                        ? Math.max(
                            0,
                            Math.min(
                              token.quota_period_used,
                              token.quota_period_limit,
                            ),
                          )
                        : null;
                      remaining = token.period_remaining;
                      if (
                        !Number.isFinite(remaining) &&
                        Number.isFinite(used)
                      ) {
                        remaining = token.quota_period_limit - used;
                      }
                      if (Number.isFinite(remaining)) {
                        remaining = Math.max(
                          0,
                          Math.min(remaining, token.quota_period_limit),
                        );
                      }
                    }
                    let remainingText = Number.isFinite(remaining)
                      ? renderQuota(remaining)
                      : '—';
                    if (!periodic && token.unlimited_quota) {
                      remainingText = t('无限额度');
                    }
                    return (
                      <tr key={token.id} role='row'>
                        <td role='cell' className='classic-token-name'>
                          <strong>{token.name || '—'}</strong>
                          {periodic && (
                            <span>
                              {periodLabel} · {t('周期额度')}
                            </span>
                          )}
                        </td>
                        <td role='cell' className='classic-token-state'>
                          <span
                            className={`classic-resource-status classic-resource-status-${status.tone}`}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td role='cell' className='classic-token-used'>
                          <span
                            className='classic-token-mobile-label'
                            aria-hidden='true'
                          >
                            {t('已用额度')}
                          </span>
                          {Number.isFinite(used) ? renderQuota(used) : '—'}
                        </td>
                        <td role='cell' className='classic-token-remaining'>
                          <span
                            className='classic-token-mobile-label'
                            aria-hidden='true'
                          >
                            {t('剩余额度')}
                          </span>
                          {remainingText}
                        </td>
                        <td role='cell' className='classic-token-expiry'>
                          <span
                            className='classic-token-mobile-label'
                            aria-hidden='true'
                          >
                            {t('有效期')}
                          </span>
                          {token.expired_time === -1
                            ? t('No expiration')
                            : workspaceDate(token.expired_time, i18n.language)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className='classic-resource-empty'>
              <p>{t('No API tokens yet')}</p>
              <Link to={to}>
                {t('Manage tokens')}
                <ArrowRight size={16} aria-hidden='true' />
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function TicketPanel({ state, onRetry, to }) {
  const { t } = useTranslation();
  const awaitingReply = state.data?.status === 'waiting_user';
  const noOpenTicket = !state.data && !state.loading && !state.error;
  let actionLabel = t('Get support');
  if (state.data) {
    actionLabel = awaitingReply ? t('Reply to ticket') : t('View ticket');
  }
  return (
    <section
      className='classic-resource-panel classic-workspace-ticket'
      data-testid='workspace-ticket'
      aria-labelledby='workspace-ticket-title'
      aria-busy={state.loading}
    >
      <div className='classic-ticket-symbol' aria-hidden='true'>
        {noOpenTicket ? (
          <CheckCircle2 size={23} />
        ) : (
          <MessageSquare size={23} />
        )}
      </div>
      <div className='classic-ticket-content'>
        <h2 id='workspace-ticket-title'>{t('Service ticket')}</h2>
        <ResourceFeedback state={state} onRetry={onRetry} />
        {state.data ? (
          <>
            <p className='classic-ticket-title'>{state.data.title}</p>
            <span
              className={`classic-resource-status classic-resource-status-${awaitingReply ? 'warning' : 'muted'}`}
            >
              {awaitingReply
                ? t('Awaiting your reply')
                : t('Support is reviewing')}
            </span>
          </>
        ) : (
          noOpenTicket && <p>{t('No open support ticket')}</p>
        )}
      </div>
      <Link className='classic-ticket-action' to={to}>
        {actionLabel}
        <ArrowRight size={16} aria-hidden='true' />
      </Link>
    </section>
  );
}
