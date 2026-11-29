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
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { Toast } from '@douyinfe/semi-ui';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { API } from '../../../helpers/api';
import TokenUsage from '../index';

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('quota_per_unit', '500000');
  vi.spyOn(Toast, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  URL.createObjectURL = vi.fn(() => 'blob:token-usage-test');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
});

function usageResponse(name = 'Initial token') {
  return {
    data: {
      success: true,
      data: {
        page: {
          items: [
            {
              token_id: 1,
              token_name: name,
              key: 'masked',
              status: 1,
              quota: 0,
            },
          ],
          total: 60,
        },
        summary: { requests: 10 },
      },
    },
  };
}

function workbookResponse() {
  return {
    data: new Blob(['test workbook'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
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

function queryParams(call) {
  return new URL(call[0], 'https://test.invalid').searchParams;
}

test('the usage overview groups all four reported metrics under a clear page heading', async () => {
  const response = usageResponse();
  response.data.data.summary = {
    quota: 1500000,
    requests: 12000,
    total_tokens: 2500000,
    active_key_count: 3,
    total_key_count: 7,
  };
  vi.spyOn(API, 'get').mockResolvedValue(response);
  render(<TokenUsage />);
  await screen.findByText('Initial token');

  expect(
    screen.getByRole('heading', { name: '令牌用量', level: 1 }),
  ).toBeVisible();
  const summary = within(screen.getByLabelText('令牌用量', { selector: 'dl' }));
  for (const value of ['$3.0000', '12.0k', '2.50M', '3/7']) {
    expect(summary.getByText(value, { exact: true })).toBeVisible();
  }
  for (const name of ['总用量', '请求次数', '总 Tokens', '活跃令牌']) {
    expect(summary.getByText(name, { exact: true })).toBeVisible();
  }
  expect(screen.getByRole('button', { name: '刷新' })).toBeEnabled();
});

test('billion-token usage uses B in both the summary and token records', async () => {
  const response = usageResponse();
  response.data.data.summary.total_tokens = 2500000000;
  response.data.data.page.items[0].total_tokens = 1250000000;
  vi.spyOn(API, 'get').mockResolvedValue(response);
  render(<TokenUsage />);
  await screen.findByText('Initial token');

  const summary = within(screen.getByLabelText('令牌用量', { selector: 'dl' }));
  expect(summary.getByText('2.50B', { exact: true })).toBeVisible();
  expect(screen.getByText('1.25B', { exact: true })).toBeVisible();
});

test('unapplied keyword edits do not change pagination, refresh, or workbook filters', async () => {
  const get = vi
    .spyOn(API, 'get')
    .mockImplementation(async (url) =>
      url.startsWith('/api/token/usage/export')
        ? workbookResponse()
        : usageResponse(),
    );
  render(<TokenUsage />);
  await screen.findByText('Initial token');
  const initial = queryParams(get.mock.calls[0]);
  await userEvent.type(
    screen.getByPlaceholderText('按令牌名称筛选'),
    'draft-only',
  );

  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(queryParams(get.mock.calls[1]).get('keyword')).toBeNull();
  expect(queryParams(get.mock.calls[1]).get('p')).toBe('2');

  await userEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  expect(queryParams(get.mock.calls[2]).get('keyword')).toBeNull();
  expect(queryParams(get.mock.calls[2]).get('start_timestamp')).toBe(
    initial.get('start_timestamp'),
  );

  await userEvent.click(
    screen.getByRole('button', { name: 'Export spreadsheet' }),
  );
  await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
  expect(get.mock.calls[3][1].params).toMatchObject({
    keyword: '',
    start_timestamp: Number(initial.get('start_timestamp')),
    end_timestamp: Number(initial.get('end_timestamp')),
  });
});

test('a failed new query retains the displayed results and their workbook filters', async () => {
  const get = vi
    .spyOn(API, 'get')
    .mockResolvedValueOnce(usageResponse('Applied token'))
    .mockResolvedValueOnce({
      data: { success: false, message: 'Query rejected' },
    })
    .mockResolvedValueOnce(workbookResponse());
  render(<TokenUsage />);
  await screen.findByText('Applied token');
  await userEvent.type(
    screen.getByPlaceholderText('按令牌名称筛选'),
    'rejected-filter',
  );
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() => expect(Toast.error).toHaveBeenCalled());
  expect(screen.getByText('Applied token')).toBeInTheDocument();

  await userEvent.click(
    screen.getByRole('button', { name: 'Export spreadsheet' }),
  );
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
  expect(get.mock.calls[2][1].params.keyword).toBe('');
});

test.each(['success', 'network failure'])(
  'a late old %s cannot replace newer results or the workbook filters',
  async (outcome) => {
    const older = pendingResponse();
    const newer = pendingResponse();
    const get = vi
      .spyOn(API, 'get')
      .mockResolvedValueOnce(usageResponse())
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)
      .mockResolvedValueOnce(workbookResponse());
    render(<TokenUsage />);
    await screen.findByText('Initial token');
    const keyword = screen.getByPlaceholderText('按令牌名称筛选');
    await userEvent.type(keyword, 'older{Enter}');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await userEvent.clear(keyword);
    await userEvent.type(keyword, 'newer{Enter}');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    await act(async () => newer.resolve(usageResponse('Newer result')));
    await screen.findByText('Newer result');
    await act(async () => {
      if (outcome === 'success') older.resolve(usageResponse('Stale result'));
      else older.reject(new Error('Stale failure'));
    });
    expect(screen.queryByText('Stale result')).not.toBeInTheDocument();
    expect(screen.getByText('Newer result')).toBeInTheDocument();
    expect(Toast.error).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole('button', { name: 'Export spreadsheet' }),
    );
    expect(get.mock.calls[3][1].params.keyword).toBe('newer');
  },
);

test('workbook export is disabled before the first successful query and while a replacement is pending', async () => {
  const first = pendingResponse();
  const second = pendingResponse();
  vi.spyOn(API, 'get')
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  render(<TokenUsage />);
  const download = screen.getByRole('button', { name: 'Export spreadsheet' });
  expect(download).toBeDisabled();

  await act(async () => first.resolve(usageResponse()));
  await screen.findByText('Initial token');
  expect(download).toBeEnabled();
  await userEvent.type(
    screen.getByPlaceholderText('按令牌名称筛选'),
    'next{Enter}',
  );
  expect(download).toBeDisabled();
  await act(async () =>
    second.resolve({ data: { success: false, message: 'Try again' } }),
  );
  expect(download).toBeEnabled();
});

test('a failed page change keeps the pagination on the page still displayed', async () => {
  const get = vi
    .spyOn(API, 'get')
    .mockResolvedValueOnce(usageResponse())
    .mockRejectedValueOnce(new Error('Page unavailable'));
  render(<TokenUsage />);
  await screen.findByText('Initial token');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(Toast.error).toHaveBeenCalled());
  expect(screen.getByRole('listitem', { name: 'Page 1' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(screen.getByText('Initial token')).toBeInTheDocument();
});

test('date shortcuts and keyword edits apply together only when the user queries', async () => {
  const get = vi
    .spyOn(API, 'get')
    .mockImplementation(async (url) =>
      url.startsWith('/api/token/usage/export')
        ? workbookResponse()
        : usageResponse(),
    );
  render(<TokenUsage />);
  await screen.findByText('Initial token');

  fireEvent.click(screen.getByRole('combobox', { name: 'Date shortcuts' }));
  const option = await screen.findByRole('option', { name: /全部时间/ });
  const popup = option.closest('[role="dialog"]');
  fireEvent.click(option);
  if (popup) {
    fireEvent.animationEnd(popup);
    fireEvent(popup, new Event('webkitAnimationEnd', { bubbles: true }));
  }
  await userEvent.type(
    screen.getByPlaceholderText('按令牌名称筛选'),
    '  applied-token  ',
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole('button', { name: '今天' }),
  ).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  const applied = queryParams(get.mock.calls[1]);
  expect(applied.get('keyword')).toBe('applied-token');
  expect(applied.get('start_timestamp')).toBeNull();
  expect(applied.get('end_timestamp')).toBeNull();
  await userEvent.click(
    screen.getByRole('button', { name: 'Export spreadsheet' }),
  );
  expect(get.mock.calls[2][1].params).toMatchObject({
    keyword: 'applied-token',
    start_timestamp: undefined,
    end_timestamp: undefined,
  });
});

test('mobile users can query and export without first opening hidden controls', async () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.spyOn(API, 'get').mockResolvedValue(usageResponse());
  render(<TokenUsage />);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Export spreadsheet' }),
    ).toBeEnabled(),
  );

  expect(
    screen.queryByRole('button', { name: '显示操作项' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '查询' })).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Export spreadsheet' }),
  ).toBeEnabled();
});
