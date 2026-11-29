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
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import SubscriptionPlansCard from '../SubscriptionPlansCard';

const { api } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

vi.mock('../../../helpers/api', () => ({ API: api }));

const translate = (key) => key;
const plan = {
  id: 7,
  title: 'Research collaboration subscription',
  price_amount: 29,
  total_amount: 100,
  duration_unit: 'month',
  duration_value: 1,
};

function subscription(amountTotal = 100, amountUsed = 25) {
  return {
    subscription: {
      id: 42,
      plan_id: 7,
      status: 'active',
      end_time: 4102444800,
      amount_total: amountTotal,
      amount_used: amountUsed,
    },
  };
}

function renderSubscription(item = subscription(), props = {}) {
  return render(
    <SubscriptionPlansCard
      t={translate}
      plans={[{ plan }]}
      activeSubscriptions={[item]}
      allSubscriptions={[item]}
      billingPreference='subscription_first'
      withCard={false}
      {...props}
    />,
  );
}

beforeEach(() => {
  // Semi measures purchase-dialog ellipsis with a layout API absent in jsdom.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => {
    const range = createRange();
    range.getBoundingClientRect = () => new DOMRect(0, 0, 200, 20);
    return range;
  });
  localStorage.clear();
  localStorage.setItem('quota_per_unit', '1');
  localStorage.setItem('quota_display_type', 'USD');
  api.get.mockReset();
  api.post.mockReset();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

test('a finite subscription exposes used, total, remaining and an accessible usage meter', () => {
  renderSubscription();

  const meter = screen.getByRole('meter', {
    name: 'Research collaboration subscription #42 已用',
  });
  expect(meter).toHaveAttribute('min', '0');
  expect(meter).toHaveAttribute('max', '100');
  expect(meter).toHaveAttribute('value', '25');
  const amounts = meter
    .closest('.classic-wallet-subscription')
    .querySelector('dl');
  expect(
    within(amounts).getByText('已用').nextElementSibling,
  ).toHaveTextContent('$25.00');
  expect(
    within(amounts).getByText('总额度').nextElementSibling,
  ).toHaveTextContent('$100.00');
  expect(
    within(amounts).getByText('剩余').nextElementSibling,
  ).toHaveTextContent('$75.00');
  expect(screen.getByText('25%')).toBeVisible();
});

test('an unlimited subscription shows its actual usage and no misleading remaining amount or meter', () => {
  renderSubscription(subscription(0, 25), { mySubscriptionsOnly: true });

  expect(screen.queryByRole('meter')).not.toBeInTheDocument();
  expect(screen.getByText('已用').nextElementSibling).toHaveTextContent(
    '$25.00',
  );
  expect(screen.getByText('总额度').nextElementSibling).toHaveTextContent(
    '不限',
  );
  expect(screen.queryByText('剩余', { exact: true })).not.toBeInTheDocument();
});

test('usage beyond the total retains the actual amount while the meter stays within its range', () => {
  renderSubscription(subscription(100, 125), { mySubscriptionsOnly: true });

  expect(screen.getByRole('meter')).toHaveAttribute('value', '100');
  expect(screen.getByText('已用').nextElementSibling).toHaveTextContent(
    '$125.00',
  );
  expect(screen.getByText('剩余').nextElementSibling).toHaveTextContent(
    '$0.00',
  );
  expect(screen.getByText('125%')).toBeVisible();
});

test('opening a plan retains its purchase details without starting a payment request', async () => {
  renderSubscription();
  await userEvent.click(screen.getByRole('button', { name: '立即订阅' }));

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('购买订阅套餐')).toBeVisible();
  expect(within(dialog).getByText(plan.title)).toBeVisible();
  expect(within(dialog).getByText('1 个月')).toBeVisible();
  expect(within(dialog).getByText('$100.00')).toBeVisible();
  expect(api.post).not.toHaveBeenCalled();
});

test('billing preference remains selectable after the subscription layout changes', async () => {
  const onChange = vi.fn();
  renderSubscription(subscription(), { onChangeBillingPreference: onChange });
  await userEvent.click(screen.getByText('优先订阅', { exact: true }));
  await userEvent.click(await screen.findByText('仅用钱包', { exact: true }));

  expect(onChange).toHaveBeenCalledWith('wallet_only');
  expect(api.post).not.toHaveBeenCalled();
});
