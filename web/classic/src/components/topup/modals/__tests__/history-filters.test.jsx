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

import React, { act } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { Modal, Toast } from '@douyinfe/semi-ui';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import TopupHistoryModal from '../TopupHistoryModal';

const { api, account } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  account: { role: 1 },
}));

vi.mock('../../../../helpers', () => ({
  API: api,
  formatPaymentAmount: (money, currency) => `${currency} ${money}`,
  isSupportedCurrencyCode: (currency) => ['CNY', 'USD'].includes(currency),
  timestamp2string: (time) => String(time),
}));
vi.mock('../../../../helpers/utils', () => ({
  isAdmin: () => account.role >= 10,
  isRoot: () => account.role === 100,
}));

const translate = (text) => text;
const methodSettings = [];
const props = {
  visible: true,
  t: translate,
  paymentMethodSettings: methodSettings,
};

function response(order = 'initial-order', status = 'success') {
  return {
    data: {
      success: true,
      data: {
        items: [
          {
            id: 1,
            user_id: 9,
            trade_no: order,
            amount: 10,
            money: 20,
            currency: 'CNY',
            status,
            payment_method: 'bank_transfer',
            create_time: 1700000000,
          },
        ],
        total: 50,
      },
    },
  };
}

function pendingResponse() {
  let resolve;
  let reject;
  const promise = new Promise((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function query(call) {
  return new URL(call[0], 'http://test.invalid').searchParams;
}

beforeEach(() => {
  account.role = 1;
  api.get.mockReset().mockResolvedValue(response());
  api.post.mockReset();
  vi.spyOn(Toast, 'error').mockImplementation(() => {});
  vi.spyOn(Toast, 'success').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('order edits stay local until submit, and pagination keeps the committed order', async () => {
  render(<TopupHistoryModal {...props} />);
  await screen.findByText('initial-order');
  const input = screen.getByPlaceholderText('订单号');
  await userEvent.type(input, '  invoice-2026  ');
  expect(api.get).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(query(api.get.mock.calls[1]).get('keyword')).toBeNull();
  expect(query(api.get.mock.calls[1]).get('p')).toBe('2');

  await userEvent.type(input, '{Enter}');
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  expect(query(api.get.mock.calls[2]).get('keyword')).toBe('invoice-2026');
  expect(query(api.get.mock.calls[2]).get('p')).toBe('1');
  await userEvent.clear(input);
  await userEvent.type(input, 'unsubmitted');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
  expect(query(api.get.mock.calls[3]).get('keyword')).toBe('invoice-2026');
  expect(query(api.get.mock.calls[3]).get('p')).toBe('2');
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(5));
  expect(query(api.get.mock.calls[4]).get('keyword')).toBe('unsubmitted');
  expect(query(api.get.mock.calls[4]).get('p')).toBe('1');
  expect(api.post).not.toHaveBeenCalled();
});

test('status changes immediately query page one without submitting the order draft', async () => {
  render(<TopupHistoryModal {...props} />);
  await screen.findByText('initial-order');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await userEvent.type(screen.getByPlaceholderText('订单号'), 'draft');
  await userEvent.click(screen.getByLabelText('状态'));
  await userEvent.click(await screen.findByText('待支付'));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  expect(query(api.get.mock.calls[2]).get('status')).toBe('pending');
  expect(query(api.get.mock.calls[2]).get('p')).toBe('1');
  expect(query(api.get.mock.calls[2]).get('keyword')).toBeNull();
});

test.each(['success', 'failure'])(
  'late old query %s cannot replace the newest result',
  async (outcome) => {
    const older = pendingResponse();
    const newer = pendingResponse();
    api.get
      .mockResolvedValueOnce(response())
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    render(<TopupHistoryModal {...props} />);
    await screen.findByText('initial-order');
    const input = screen.getByPlaceholderText('订单号');
    await userEvent.type(input, 'older{Enter}');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await userEvent.clear(input);
    await userEvent.type(input, 'newer{Enter}');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(api.get.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => newer.resolve(response('new-result')));
    await screen.findByText('new-result');
    await act(async () =>
      outcome === 'success'
        ? older.resolve(response('stale-order'))
        : older.reject(new Error('stale failure')),
    );
    expect(screen.queryByText('stale-order')).not.toBeInTheDocument();
    expect(screen.getByText('new-result')).toBeVisible();
    expect(Toast.error).not.toHaveBeenCalled();
  },
);

test('closing and reopening cancels old requests even when the next query is identical', async () => {
  const oldRequest = pendingResponse();
  api.get
    .mockReturnValueOnce(oldRequest.promise)
    .mockResolvedValueOnce(response('reopened-order'));
  const { rerender } = render(<TopupHistoryModal {...props} />);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  rerender(<TopupHistoryModal {...props} visible={false} />);
  expect(api.get.mock.calls[0][1].signal.aborted).toBe(true);
  rerender(<TopupHistoryModal {...props} />);
  await screen.findByText('reopened-order');
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(api.get.mock.calls[1][1].disableDuplicate).toBe(true);
  await act(async () => oldRequest.resolve(response('closed-order')));
  expect(screen.queryByText('closed-order')).not.toBeInTheDocument();
  expect(screen.getByText('reopened-order')).toBeVisible();
});

test('query failures do not present an older page as the new result and can be retried', async () => {
  api.get
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce({
      data: { success: false, message: 'History unavailable' },
    })
    .mockResolvedValueOnce(response('recovered-order'));
  render(<TopupHistoryModal {...props} />);
  await screen.findByText('initial-order');
  await userEvent.type(
    screen.getByPlaceholderText('订单号'),
    'requested{Enter}',
  );
  await screen.findByText('History unavailable');
  expect(screen.queryByText('initial-order')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await screen.findByText('recovered-order');
  expect(query(api.get.mock.calls[2]).get('keyword')).toBe('requested');
});

test('admin completion retains confirmation and refreshes the latest filters after a delayed mutation', async () => {
  account.role = 10;
  api.get.mockResolvedValue(response('pending-order', 'pending'));
  const completion = pendingResponse();
  api.post.mockReturnValue(completion.promise);
  const confirm = vi.spyOn(Modal, 'confirm').mockImplementation(() => {});
  render(<TopupHistoryModal {...props} />);
  await screen.findByText('pending-order');
  await userEvent.click(screen.getByRole('button', { name: '补单' }));
  expect(api.post).not.toHaveBeenCalled();
  act(() => {
    void confirm.mock.calls[0][0].onOk();
  });
  expect(api.post).toHaveBeenCalledWith('/api/user/topup/complete', {
    trade_no: 'pending-order',
  });
  await userEvent.type(
    screen.getByPlaceholderText('订单号'),
    'latest-filter{Enter}',
  );
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  await act(async () => completion.resolve({ data: { success: true } }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  expect(query(api.get.mock.calls[2]).get('keyword')).toBe('latest-filter');
  expect(
    screen.queryByRole('button', { name: '创建充值记录' }),
  ).not.toBeInTheDocument();
});

test('root can still create a manual record with the original payload and ordinary users cannot see admin actions', async () => {
  const { unmount } = render(<TopupHistoryModal {...props} />);
  await screen.findByText('initial-order');
  expect(screen.queryByText('用户ID')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '补单' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '创建充值记录' }),
  ).not.toBeInTheDocument();
  unmount();
  account.role = 100;
  api.get.mockImplementation(async (url) =>
    url.startsWith('/api/user/?')
      ? {
          data: {
            success: true,
            data: { items: [{ id: 9, username: 'sample' }] },
          },
        }
      : response(),
  );
  api.post.mockResolvedValue({ data: { success: true } });
  render(<TopupHistoryModal {...props} />);
  await screen.findByText('initial-order');
  await userEvent.click(screen.getByRole('button', { name: '创建充值记录' }));
  const manual = screen
    .getByRole('heading', { name: '创建充值记录' })
    .closest('[role="dialog"]');
  await userEvent.click(await within(manual).findByText('选择用户'));
  const userOption = await screen.findByText('ID 9 · sample');
  const popup = userOption.closest('.semi-popover-wrapper');
  await userEvent.click(userOption);
  // Semi commits controlled selections after the popup's exit animation; jsdom
  // does not run CSS animations. React's jsdom feature detection also uses the
  // WebKit event name, so dispatch both supported completion events.
  fireEvent.animationEnd(popup);
  fireEvent(popup, new Event('webkitAnimationEnd', { bubbles: true }));
  await within(manual).findByText('ID 9 · sample');
  await userEvent.click(
    within(manual).getByRole('button', { name: 'confirm', exact: true }),
  );
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/api/user/topup/manual', {
      user_id: 9,
      payment_method: 'bank_transfer',
      amount: 1,
      money: 0,
      currency: 'CNY',
      invoice_amount: 0,
      invoice_currency: 'CNY',
      create_time: expect.any(Number),
      credit_balance: false,
    }),
  );
});
