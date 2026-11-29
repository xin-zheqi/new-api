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
import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SubscriptionPanel, TicketPanel, TokenPanel } from '../ResourcePanels';

const now = 1800000000;

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('quota_display_type', 'USD');
  localStorage.setItem('quota_per_unit', '100');
  vi.spyOn(Date, 'now').mockReturnValue(now * 1000 + 900);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function renderSubscription(item) {
  return render(
    <MemoryRouter>
      <SubscriptionPanel
        state={{
          loading: false,
          error: null,
          data: { total: 1, items: [item] },
        }}
        onRetry={vi.fn()}
        to='/console/topup'
      />
    </MemoryRouter>,
  );
}

test.each([
  ['at the reset second', now, 100],
  ['after the reset second', now - 60, 30],
])(
  'a finite subscription %s shows pending allowance instead of stale quota',
  (_label, resetTime, used) => {
    const item = Object.freeze({
      id: 1,
      title: 'Research plan',
      amount_total: 100,
      amount_used: used,
      end_time: now + 86400,
      next_reset_time: resetTime,
    });

    renderSubscription(item);

    const subscription = screen.getByRole('listitem');
    expect(
      within(subscription).getByText('Allowance reset pending'),
    ).toBeVisible();
    expect(
      within(subscription).queryByText('剩余额度'),
    ).not.toBeInTheDocument();
    expect(
      within(subscription).queryByText(/^Resets /),
    ).not.toBeInTheDocument();
    expect(within(subscription).getByText(/^Expires /)).toBeVisible();
    expect(subscription.querySelector('.classic-quota-track')).toBeNull();
    expect(subscription.querySelector('.classic-quota-exhausted')).toBeNull();
    expect(item.amount_used).toBe(used);
  },
);

test('an exhausted subscription with a future reset keeps its current zero allowance', () => {
  renderSubscription({
    id: 1,
    title: 'Research plan',
    amount_total: 100,
    amount_used: 100,
    end_time: now + 86400,
    next_reset_time: now + 3600,
  });

  const subscription = screen.getByRole('listitem');
  expect(within(subscription).getByText('$0.00')).toBeVisible();
  expect(within(subscription).getByText('剩余额度')).toBeVisible();
  expect(within(subscription).getByText(/^Resets /)).toBeVisible();
  expect(
    within(subscription).queryByText('Allowance reset pending'),
  ).not.toBeInTheDocument();
  expect(subscription.querySelector('.classic-quota-track')).not.toBeNull();
});

test.each([0, now - 60])(
  'an unlimited subscription with reset time %i remains unlimited',
  (resetTime) => {
    renderSubscription({
      id: 1,
      title: 'Unlimited plan',
      amount_total: 0,
      amount_used: 100,
      end_time: now + 86400,
      next_reset_time: resetTime,
    });

    const subscription = screen.getByRole('listitem');
    expect(within(subscription).getByText('不限')).toBeVisible();
    expect(
      within(subscription).queryByText('Allowance reset pending'),
    ).not.toBeInTheDocument();
    expect(subscription.querySelector('.classic-quota-exhausted')).toBeNull();
  },
);

test.each([
  ['never expires', 1, -1, '已启用'],
  ['zero timestamp is expired', 1, 0, '已过期'],
  ['other negative timestamps are expired', 1, -2, '已过期'],
  ['previous second is expired', 1, now - 1, '已过期'],
  ['current integer second is enabled', 1, now, '已启用'],
  ['future second is enabled', 1, now + 1, '已启用'],
  ['disabled status takes precedence over expiration', 2, now - 1, '已禁用'],
  ['exhausted status takes precedence over expiration', 4, now - 1, '已耗尽'],
])(
  'token status follows backend validation: %s',
  (_label, status, expiredTime, expected) => {
    render(
      <MemoryRouter>
        <TokenPanel
          state={{
            loading: false,
            error: null,
            data: {
              total: 1,
              items: [
                {
                  id: 1,
                  name: 'Research token',
                  status,
                  expired_time: expiredTime,
                },
              ],
            },
          }}
          onRetry={vi.fn()}
          to='/console/token'
        />
      </MemoryRouter>,
    );

    const tokenRow = screen.getByRole('row', { name: /Research token/ });
    expect(within(tokenRow).getByText(expected)).toBeVisible();
    if (expiredTime === -1) {
      expect(within(tokenRow).getByText('No expiration')).toBeVisible();
    }
  },
);

test.each([
  ['loading', { loading: true, error: null, data: null }],
  ['failed', { loading: false, error: 'Network unavailable', data: null }],
])(
  'a %s ticket summary does not show the no-open-ticket success symbol',
  (_label, state) => {
    render(
      <MemoryRouter>
        <TicketPanel state={state} onRetry={vi.fn()} to='/console/ticket' />
      </MemoryRouter>,
    );

    const panel = screen.getByRole('region', { name: 'Service ticket' });
    expect(
      within(panel).queryByText('No open support ticket'),
    ).not.toBeInTheDocument();
    expect(panel.querySelector('svg.lucide-circle-check')).toBeNull();
    expect(panel.querySelector('svg.lucide-message-square')).not.toBeNull();
  },
);

test.each([
  [
    'finite',
    { used_quota: 1200, remain_quota: 3400 },
    '$12.00',
    '$34.00',
    null,
  ],
  ['exhausted', { used_quota: 1200, remain_quota: 0 }, '$12.00', '$0.00', null],
  [
    'unlimited',
    { used_quota: 1200, remain_quota: 0, unlimited_quota: true },
    '$12.00',
    '无限额度',
    null,
  ],
  ...['day', 'week', 'month'].map((period) => [
    period,
    {
      used_quota: 99999,
      remain_quota: 99999,
      unlimited_quota: true,
      quota_period: period,
      quota_period_limit: 1000,
      quota_period_used: 300,
      period_remaining: 650,
    },
    '$3.00',
    '$6.50',
    { day: '每天', week: '每周', month: '每月' }[period],
  ]),
  [
    'reset period',
    {
      quota_period: 'day',
      quota_period_limit: 1000,
      quota_period_used: 0,
      period_remaining: 1000,
    },
    '$0.00',
    '$10.00',
    '每天',
  ],
  [
    'legacy period response',
    { quota_period: 'week', quota_period_limit: 1000, quota_period_used: 300 },
    '$3.00',
    '$7.00',
    '每周',
  ],
  ['missing quota', {}, '—', '—', null],
])(
  'token quota preview preserves %s semantics',
  (_label, quota, used, remaining, period) => {
    render(
      <MemoryRouter>
        <TokenPanel
          state={{
            loading: false,
            error: null,
            data: {
              total: 1,
              items: [
                {
                  id: 1,
                  name: 'Quota token',
                  status: 1,
                  expired_time: -1,
                  ...quota,
                },
              ],
            },
          }}
          onRetry={vi.fn()}
          to='/console/token'
        />
      </MemoryRouter>,
    );
    const row = screen.getByRole('row', { name: /Quota token/ });
    const cells = within(row).getAllByRole('cell');
    expect(within(cells[2]).getByText(used)).toBeVisible();
    expect(within(cells[3]).getByText(remaining)).toBeVisible();
    if (period)
      expect(within(cells[0]).getByText(`${period} · 周期额度`)).toBeVisible();
    expect(screen.getByRole('link', { name: '管理' })).toHaveAttribute(
      'href',
      '/console/token',
    );
  },
);

test('a confirmed empty ticket summary shows the no-open-ticket success state', () => {
  render(
    <MemoryRouter>
      <TicketPanel
        state={{ loading: false, error: null, data: null }}
        onRetry={vi.fn()}
        to='/console/ticket'
      />
    </MemoryRouter>,
  );

  const panel = screen.getByRole('region', { name: 'Service ticket' });
  expect(within(panel).getByText('No open support ticket')).toBeVisible();
  expect(panel.querySelector('svg.lucide-circle-check')).not.toBeNull();
});
