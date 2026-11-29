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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../helpers/api';
import { useLogsData } from '../useUsageLogsData';

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(API, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.includes('/stat?')
        ? { quota: 42000, count: 8, token: 1250000000, rpm: 2, tpm: 4400 }
        : { items: [], total: 0, page: 1, page_size: 10 },
    },
  }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

test.each([1, 100])(
  'summary and list preserve filter values and role scope (%i)',
  async (role) => {
    localStorage.setItem('user', JSON.stringify({ id: 7, role }));
    const values = {
      dateRange: ['2026-11-28 00:00:00', '2026-11-28 12:00:00'],
      token_name: '研究 & 教学',
      model_name: 'gpt-4.1',
      group: 'project A+B',
      request_id: 'request&1=?',
      username: 'research-office',
      channel: '42',
      logType: '2',
    };
    const { result } = renderHook(() => useLogsData());
    await act(async () =>
      result.current.setFormApi({ getValues: () => values }),
    );
    await act(async () => result.current.loadLogs(1, 10));
    const urls = API.get.mock.calls.map(
      ([url]) => new URL(url, 'http://localhost'),
    );
    const stats = urls.filter((url) => url.pathname.endsWith('/stat'));
    const list = urls.filter((url) => url.pathname.endsWith('/')).at(-1);
    const stat = stats.at(-1);
    for (const field of ['token_name', 'model_name', 'group', 'request_id']) {
      expect(stat.searchParams.get(field)).toBe(values[field]);
      expect(list.searchParams.get(field)).toBe(values[field]);
    }
    expect(stat.searchParams.get('type')).toBe('2');
    expect(stat.pathname).toBe(
      role === 100 ? '/api/log/stat' : '/api/log/self/stat',
    );
    expect(stat.searchParams.get('username')).toBe(
      role === 100 ? 'research-office' : null,
    );
    expect(stat.searchParams.get('channel')).toBe(role === 100 ? '42' : null);
    expect(result.current.stat.token).toBe(1250000000);
  },
);

test('an older summary response cannot overwrite a newer filter result', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const pending = [];
  API.get.mockImplementation((url) => {
    if (url.includes('/stat?'))
      return new Promise((resolve) => pending.push(resolve));
    return Promise.resolve({
      data: {
        success: true,
        data: { items: [], total: 0, page: 1, page_size: 10 },
      },
    });
  });
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(pending).toHaveLength(1));
  let latest;
  act(() => {
    latest = result.current.handleEyeClick();
  });
  await act(async () => {
    pending[1]({
      data: { success: true, data: { quota: 2, count: 2, token: 20 } },
    });
    await latest;
  });
  await act(async () =>
    pending[0]({
      data: { success: true, data: { quota: 1, count: 1, token: 10 } },
    }),
  );
  expect(result.current.stat.count).toBe(2);
  expect(result.current.loadingStat).toBe(false);
});

test('pagination keeps the applied filters when the form contains an unsubmitted draft', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const values = { token_name: 'applied' };
  const { result } = renderHook(() => useLogsData());
  await act(async () => result.current.setFormApi({ getValues: () => values }));
  await act(async () => result.current.refresh());
  const callsBeforePage = API.get.mock.calls.length;
  values.token_name = 'unsubmitted';
  await act(async () => result.current.handlePageChange(2));
  await waitFor(() => expect(result.current.loading).toBe(false));
  const pageURL = new URL(API.get.mock.calls.at(-1)[0], 'http://localhost');
  expect(pageURL.searchParams.get('token_name')).toBe('applied');
  expect(pageURL.searchParams.get('p')).toBe('2');
  expect(API.get.mock.calls).toHaveLength(callsBeforePage + 1);
  expect(result.current.stat.count).toBe(8);
  await act(async () => result.current.handlePageSizeChange(25));
  const resized = new URL(API.get.mock.calls.at(-1)[0], 'http://localhost');
  expect(resized.searchParams.get('token_name')).toBe('applied');
  expect(resized.searchParams.get('p')).toBe('1');
  expect(resized.searchParams.get('page_size')).toBe('25');
});

test('a failed aggregate cannot display the previous filter totals as current', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  API.get.mockImplementation(async (url) => {
    if (url.includes('/stat?')) throw new Error('aggregate unavailable');
    return {
      data: {
        success: true,
        data: { items: [], total: 13, page: 1, page_size: 10 },
      },
    };
  });
  await act(async () => result.current.refresh());
  expect(result.current.logCount).toBe(13);
  expect(result.current.stat).toBeNull();
  expect(result.current.showStat).toBe(false);
  expect(result.current.loadingStat).toBe(false);
});

test('a failed list query keeps the previous records and their statistics together', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  const previousStat = result.current.stat;
  API.get.mockResolvedValue({
    data: { success: false, message: 'query unavailable' },
  });
  await act(async () => result.current.refresh());
  expect(result.current.stat).toBe(previousStat);
  expect(result.current.showStat).toBe(true);
  expect(result.current.loading).toBe(false);
  expect(API.get.mock.calls.at(-1)[0]).not.toContain('/stat?');
});

test('an initial list failure settles loading and leaves totals unavailable', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  API.get.mockRejectedValue(new Error('list unavailable'));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.stat).toBeNull());
  expect(result.current.loading).toBe(false);
  expect(result.current.loadingStat).toBe(false);
  expect(result.current.canExportLogs).toBe(false);
});

test('a late list response cannot replace a newer list and aggregate pair', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  const pending = [];
  const statistics = [];
  API.get.mockImplementation((url) => {
    if (url.includes('/stat?')) {
      statistics.push(url);
      return Promise.resolve({
        data: { success: true, data: { count: 13, token: 130 } },
      });
    }
    return new Promise((resolve) => pending.push(resolve));
  });
  let older;
  let newer;
  act(() => {
    older = result.current.loadLogs(1, 10);
    newer = result.current.loadLogs(2, 10);
  });
  await act(async () => {
    pending[1]({
      data: {
        success: true,
        data: { items: [], total: 13, page: 2, page_size: 10 },
      },
    });
    await newer;
  });
  await act(async () => {
    pending[0]({
      data: {
        success: true,
        data: { items: [], total: 5, page: 1, page_size: 10 },
      },
    });
    await older;
  });
  expect(result.current.logCount).toBe(13);
  expect(result.current.activePage).toBe(2);
  expect(result.current.stat.count).toBe(13);
  expect(statistics).toHaveLength(2);
});

test('list and statistics start concurrently but totals wait for the matching list to commit', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  let resolveList;
  let resolveStat;
  API.get.mockImplementation(
    (url) =>
      new Promise((resolve) => {
        if (url.includes('/stat?')) resolveStat = resolve;
        else resolveList = resolve;
      }),
  );
  let refreshing;
  act(() => {
    refreshing = result.current.refresh();
  });
  expect(resolveList).toBeTypeOf('function');
  expect(resolveStat).toBeTypeOf('function');
  await act(async () =>
    resolveStat({ data: { success: true, data: { count: 13, token: 130 } } }),
  );
  expect(result.current.stat.count).toBe(8);
  await act(async () => {
    resolveList({
      data: {
        success: true,
        data: { items: [], total: 13, page: 1, page_size: 10 },
      },
    });
    await refreshing;
  });
  expect(result.current.logCount).toBe(13);
  expect(result.current.stat.count).toBe(13);
});

test('a successful concurrent aggregate is ignored when the matching list fails', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  const previous = result.current.stat;
  API.get.mockImplementation(async (url) => ({
    data: url.includes('/stat?')
      ? { success: true, data: { count: 99, token: 990 } }
      : { success: false, message: 'query unavailable' },
  }));
  await act(async () => result.current.refresh());
  expect(result.current.stat).toBe(previous);
  expect(result.current.showStat).toBe(true);
  expect(result.current.loadingStat).toBe(false);
});

test('an aggregate rejection is handled while its list request is still pending', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  const previous = result.current.stat;
  let rejectStat;
  let resolveList;
  API.get.mockImplementation(
    (url) =>
      new Promise((resolve, reject) => {
        if (url.includes('/stat?')) rejectStat = reject;
        else resolveList = resolve;
      }),
  );
  let refreshing;
  act(() => {
    refreshing = result.current.refresh();
  });
  await act(async () => rejectStat(new Error('aggregate unavailable')));
  expect(result.current.stat).toBe(previous);
  await act(async () => {
    resolveList({ data: { success: false, message: 'list unavailable' } });
    await refreshing;
  });
  expect(result.current.stat).toBe(previous);
  expect(result.current.loading).toBe(false);
  expect(result.current.loadingStat).toBe(false);
});

test('a delayed aggregate cannot be attached to a newly applied list scope', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  const pending = [];
  API.get.mockImplementation((url) => {
    if (url.includes('/stat?'))
      return new Promise((resolve) => pending.push(resolve));
    return Promise.resolve({
      data: {
        success: true,
        data: { items: [], total: 0, page: 1, page_size: 10 },
      },
    });
  });
  let older;
  let newer;
  act(() => {
    older = result.current.refresh();
  });
  await waitFor(() => expect(result.current.loadingStat).toBe(true));
  act(() => {
    newer = result.current.refresh();
  });
  await waitFor(() => expect(pending).toHaveLength(2));
  await act(async () => {
    pending[1]({ data: { success: true, data: { count: 22, token: 220 } } });
    await newer;
  });
  await act(async () => {
    pending[0]({ data: { success: true, data: { count: 11, token: 110 } } });
    await older;
  });
  expect(result.current.stat.count).toBe(22);
  expect(result.current.loadingStat).toBe(false);
});

test('pagination does not discard a pending aggregate for its unchanged scope', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  let resolveStat;
  API.get.mockImplementation((url) => {
    if (url.includes('/stat?'))
      return new Promise((resolve) => {
        resolveStat = resolve;
      });
    const page = Number(new URL(url, 'http://localhost').searchParams.get('p'));
    return Promise.resolve({
      data: {
        success: true,
        data: { items: [], total: 25, page, page_size: 10 },
      },
    });
  });
  let refreshing;
  act(() => {
    refreshing = result.current.refresh();
  });
  await waitFor(() => expect(result.current.loadingStat).toBe(true));
  await act(async () => result.current.handlePageChange(2));
  await act(async () => {
    resolveStat({ data: { success: true, data: { count: 25, token: 250 } } });
    await refreshing;
  });
  expect(result.current.activePage).toBe(2);
  expect(result.current.stat.count).toBe(25);
});

test('a failed new list settles an older pending aggregate state', async () => {
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  const { result } = renderHook(() => useLogsData());
  await waitFor(() => expect(result.current.showStat).toBe(true));
  let resolvePrevious;
  API.get.mockImplementation((url) => {
    if (url.includes('/stat?'))
      return new Promise((resolve) => {
        resolvePrevious = resolve;
      });
    return Promise.resolve({
      data: {
        success: true,
        data: { items: [], total: 25, page: 1, page_size: 10 },
      },
    });
  });
  let previous;
  act(() => {
    previous = result.current.refresh();
  });
  await waitFor(() => expect(result.current.loadingStat).toBe(true));
  API.get.mockResolvedValue({
    data: { success: false, message: 'new query unavailable' },
  });
  await act(async () => result.current.refresh());
  expect(result.current.loading).toBe(false);
  expect(result.current.loadingStat).toBe(false);
  await act(async () => {
    resolvePrevious({
      data: { success: true, data: { count: 25, token: 250 } },
    });
    await previous;
  });
  expect(result.current.stat).toBeNull();
  expect(result.current.loadingStat).toBe(false);
});
