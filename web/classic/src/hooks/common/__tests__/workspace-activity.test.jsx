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

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { API } from '../../../helpers/api';
import { useWorkspaceActivity } from '../useWorkspaceActivity';

vi.mock('../../../helpers/api', () => ({ API: { get: vi.fn() } }));
const props = { userId: 7, enabled: true, showLogs: true, showUsage: true };
const logs = {
  start_timestamp: 100,
  end_timestamp: 7200,
  items: [
    {
      created_at: 7200,
      model_name: 'research-model',
      token_name: 'research',
      type: 2,
      quota: 2,
      prompt_tokens: 20,
      completion_tokens: 10,
    },
  ],
};
const usage = {
  enabled: true,
  start_timestamp: 3600,
  end_timestamp: 7200,
  bucket_seconds: 3600,
  quota: 2,
  count: 1,
  token_used: 30,
  hourly: [{ created_at: 7200, quota: 2, count: 1, token_used: 30 }],
};
const response = (data) => ({ data: { success: true, data } });
beforeEach(() => API.get.mockReset());
afterEach(cleanup);

test.each([
  { ...props, enabled: false },
  { ...props, userId: undefined },
  { ...props, showLogs: false, showUsage: false },
])('hidden or unauthenticated activity sends no query: %j', async (input) => {
  const { result } = renderHook(() => useWorkspaceActivity(input));
  await act(async () => {});
  expect(API.get).not.toHaveBeenCalled();
  expect(result.current.logs.data).toBeNull();
  expect(result.current.usage.data).toBeNull();
});

test('loads only requested sections and never sends a user selector or full-log query', async () => {
  API.get.mockResolvedValue(response({ logs }));
  const { result } = renderHook(() =>
    useWorkspaceActivity({ ...props, showUsage: false }),
  );
  await waitFor(() => expect(result.current.logs.data).toEqual(logs));
  expect(result.current.usage.data).toBeNull();
  expect(API.get).toHaveBeenCalledTimes(1);
  expect(API.get.mock.calls[0][0]).toBe('/api/user/self/workspace/activity');
  expect(API.get.mock.calls[0][1].params).toEqual({ logs: true, usage: false });
});

test('usage requests local day start and accepts server-disabled statistics', async () => {
  API.get.mockResolvedValue(response({ usage: { enabled: false } }));
  const { result } = renderHook(() =>
    useWorkspaceActivity({ ...props, showLogs: false }),
  );
  await waitFor(() =>
    expect(result.current.usage.data).toEqual({ enabled: false }),
  );
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  expect(API.get.mock.calls[0][1].params).toEqual({
    logs: false,
    usage: true,
    start_timestamp: day.getTime() / 1000,
  });
});

test('refresh failure retains previous records, reports error, and retry recovers', async () => {
  API.get
    .mockResolvedValueOnce(response({ logs, usage }))
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(response({ logs: { ...logs, items: [] }, usage }));
  const { result } = renderHook(() => useWorkspaceActivity(props));
  await waitFor(() => expect(result.current.logs.data).toEqual(logs));
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.logs.error).toBeTruthy());
  expect(result.current.logs.data).toEqual(logs);
  expect(result.current.usage.data).toEqual(usage);
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.logs.data.items).toEqual([]));
  expect(result.current.logs.error).toBeNull();
});

test('account changes and hiding sections mask previous data and ignore old responses', async () => {
  let resolveOld;
  API.get
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    )
    .mockResolvedValueOnce(response({ logs: { ...logs, items: [] } }));
  const { result, rerender } = renderHook(
    (input) => useWorkspaceActivity(input),
    { initialProps: props },
  );
  const oldSignal = API.get.mock.calls[0][1].signal;
  rerender({ ...props, userId: 8, showUsage: false });
  expect(result.current.logs.data).toBeNull();
  expect(result.current.usage.data).toBeNull();
  await waitFor(() => expect(result.current.logs.data?.items).toEqual([]));
  expect(oldSignal.aborted).toBe(true);
  await act(async () => resolveOld(response({ logs, usage })));
  expect(result.current.logs.data.items).toEqual([]);
  expect(result.current.usage.data).toBeNull();
});

test('malformed statistics do not replace valid logs or become a zero statistic', async () => {
  API.get.mockResolvedValue(
    response({ logs, usage: { ...usage, count: 'wrong' } }),
  );
  const { result } = renderHook(() => useWorkspaceActivity(props));
  await waitFor(() => expect(result.current.usage.error).toBeTruthy());
  expect(result.current.usage.data).toBeNull();
  expect(result.current.logs.data).toEqual(logs);
});

test.each([
  ['3600', 300],
  ['10800', 900],
  ['18000', 900],
  ['3600', 3600],
])(
  'the %s-second preview accepts recorded %i-second buckets without reloading recent logs',
  async (usageRange, bucketSeconds) => {
    const data = {
      ...usage,
      end_timestamp: usage.start_timestamp + Number(usageRange),
      bucket_seconds: bucketSeconds,
    };
    API.get
      .mockResolvedValueOnce(response({ logs, usage }))
      .mockResolvedValueOnce(response({ usage: data }));
    const { result, rerender } = renderHook(
      (input) => useWorkspaceActivity(input),
      { initialProps: props },
    );
    await waitFor(() => expect(result.current.logs.data).toEqual(logs));
    rerender({ ...props, usageRange });
    await waitFor(() => expect(result.current.usage.data).toEqual(data));
    expect(result.current.usage.error).toBeNull();
    expect(result.current.logs.data).toEqual(logs);
    expect(API.get.mock.calls[1][1].params).toEqual({
      logs: false,
      usage: true,
      range_seconds: Number(usageRange),
    });
  },
);

test.each([
  ['unsupported precision', '3600', { bucket_seconds: 60 }],
  ['wrong short-range precision', '3600', { bucket_seconds: 900 }],
  ['fine precision on a long range', '86400', { bucket_seconds: 300 }],
  ['range wider than requested', '3600', { end_timestamp: 10800 }],
  ['unaligned range', '3600', { start_timestamp: 3601 }],
  ['missing bucket fields', '3600', { hourly: [null] }],
  [
    'unaligned bucket',
    '3600',
    { hourly: [{ ...usage.hourly[0], created_at: 7100 }] },
  ],
  [
    'bucket outside the requested window',
    '3600',
    { hourly: [{ ...usage.hourly[0], created_at: 10800 }] },
  ],
  ['duplicate buckets', '3600', { hourly: [usage.hourly[0], usage.hourly[0]] }],
  [
    'out-of-order buckets',
    '3600',
    {
      hourly: [
        usage.hourly[0],
        { ...usage.hourly[0], created_at: usage.start_timestamp },
      ],
    },
  ],
  [
    'more buckets than the requested window',
    '3600',
    {
      hourly: Array.from({ length: 14 }, () => usage.hourly[0]),
      bucket_seconds: 300,
    },
  ],
])(
  'malformed usage with %s stays an error instead of plotting it',
  async (_, usageRange, overrides) => {
    API.get.mockResolvedValue(
      response({ logs, usage: { ...usage, ...overrides } }),
    );
    const { result } = renderHook(() =>
      useWorkspaceActivity({ ...props, usageRange }),
    );
    await waitFor(() => expect(result.current.usage.error).toBeTruthy());
    expect(result.current.usage.data).toBeNull();
    expect(result.current.logs.data).toEqual(logs);
  },
);
