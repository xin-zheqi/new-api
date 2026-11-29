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
import { useWorkspaceSummary } from '../useWorkspaceSummary';

vi.mock('../../../helpers/api', () => ({ API: { get: vi.fn() } }));

const allVisible = {
  userId: 7,
  showTokens: true,
  showSubscriptions: true,
  showTicket: true,
};
const tokens = { total: 2, items: [{ id: 1, name: 'Research token' }] };
const subscriptions = {
  total: 1,
  items: [
    {
      id: 3,
      plan_id: 5,
      title: 'Research plan',
      amount_total: 100,
      amount_used: 10,
      end_time: 2000000000,
      next_reset_time: 0,
    },
  ],
};
const ticket = {
  id: 9,
  title: 'Model access',
  status: 'waiting_user',
  last_message_at: 1795800000,
};
const success = (data) => ({ data: { success: true, data } });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  API.get.mockReset();
  API.get.mockImplementation(async (endpoint) =>
    success(endpoint === '/api/token/' ? tokens : { subscriptions, ticket }),
  );
});
afterEach(cleanup);

test.each([
  { ...allVisible, enabled: false },
  { ...allVisible, userId: null },
  { userId: 7 },
])(
  'does not fetch disabled, unauthenticated or hidden workbench modules: %j',
  async (props) => {
    const { result } = renderHook(() => useWorkspaceSummary(props));
    await act(async () => {});
    expect(API.get).not.toHaveBeenCalled();
    for (const key of ['tokens', 'subscriptions', 'ticket']) {
      expect(result.current[key]).toEqual({
        data: null,
        loading: false,
        error: null,
      });
    }
  },
);

test.each([
  ['showTokens', '/api/token/', 'tokens', tokens],
  [
    'showSubscriptions',
    '/api/user/self/workspace',
    'subscriptions',
    subscriptions,
  ],
  ['showTicket', '/api/user/self/workspace', 'ticket', ticket],
])(
  'loads only the endpoint needed by %s and leaves hidden modules empty',
  async (flag, endpoint, module, data) => {
    const { result } = renderHook(() =>
      useWorkspaceSummary({ userId: 7, [flag]: true }),
    );
    await waitFor(() => expect(result.current[module].loading).toBe(false));
    expect(result.current[module]).toEqual({
      data,
      loading: false,
      error: null,
    });
    expect(API.get).toHaveBeenCalledTimes(1);
    expect(API.get.mock.calls[0][0]).toBe(endpoint);
    for (const hidden of ['tokens', 'subscriptions', 'ticket'].filter(
      (key) => key !== module,
    )) {
      expect(result.current[hidden]).toEqual({
        data: null,
        loading: false,
        error: null,
      });
    }
  },
);

test('loads bounded endpoints concurrently and renders each settled module independently', async () => {
  const tokenRequest = deferred();
  const summaryRequest = deferred();
  API.get.mockImplementation((endpoint) =>
    endpoint === '/api/token/' ? tokenRequest.promise : summaryRequest.promise,
  );
  const { result } = renderHook(() => useWorkspaceSummary(allVisible));
  expect(API.get.mock.calls.map(([url]) => url)).toEqual([
    '/api/token/',
    '/api/user/self/workspace',
  ]);
  expect(API.get.mock.calls[0][1]).toMatchObject({
    params: { p: 1, size: 3 },
    timeout: 15000,
    skipErrorHandler: true,
    disableDuplicate: true,
  });
  expect(result.current.tokens.loading).toBe(true);
  expect(result.current.subscriptions.loading).toBe(true);
  await act(async () => tokenRequest.resolve(success(tokens)));
  expect(result.current.tokens.data).toEqual(tokens);
  expect(result.current.tokens.loading).toBe(false);
  expect(result.current.subscriptions.loading).toBe(true);
  await act(async () =>
    summaryRequest.resolve(success({ subscriptions, ticket })),
  );
  expect(result.current.subscriptions.data).toEqual(subscriptions);
  expect(result.current.ticket.data).toEqual(ticket);
  expect(API.get).toHaveBeenCalledTimes(2);
});

test('only successful zero counts are empty data; failed modules stay unknown without retrying', async () => {
  API.get.mockImplementation(async (endpoint) =>
    endpoint === '/api/token/'
      ? { data: { success: false, message: 'temporary failure' } }
      : success({ subscriptions: { total: 0, items: [] }, ticket: null }),
  );
  const { result } = renderHook(() => useWorkspaceSummary(allVisible));
  await waitFor(() =>
    expect(result.current.tokens.error).toBeInstanceOf(Error),
  );
  expect(result.current.tokens.data).toBeNull();
  expect(result.current.subscriptions).toEqual({
    data: { total: 0, items: [] },
    loading: false,
    error: null,
  });
  expect(result.current.ticket).toEqual({
    data: null,
    loading: false,
    error: null,
  });
  await act(async () => {});
  expect(API.get).toHaveBeenCalledTimes(2);
});

test('a malformed summary section does not discard another valid section', async () => {
  API.get.mockResolvedValue(success({ subscriptions: { items: [] }, ticket }));
  const { result } = renderHook(() =>
    useWorkspaceSummary({
      userId: 7,
      showSubscriptions: true,
      showTicket: true,
    }),
  );
  await waitFor(() =>
    expect(result.current.subscriptions.error).toBeInstanceOf(Error),
  );
  expect(result.current.subscriptions.data).toBeNull();
  expect(result.current.ticket).toEqual({
    data: ticket,
    loading: false,
    error: null,
  });
});

test('manual refresh preserves last good data on failure and exposes independent errors', async () => {
  const { result } = renderHook(() => useWorkspaceSummary(allVisible));
  await waitFor(() => expect(result.current.ticket.data).toEqual(ticket));
  const tokenFailure = new Error('Token service unavailable');
  const summaryFailure = new Error('Summary unavailable');
  API.get.mockImplementation((endpoint) =>
    Promise.reject(endpoint === '/api/token/' ? tokenFailure : summaryFailure),
  );
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.tokens.error).toBe(tokenFailure));
  expect(result.current.tokens.data).toEqual(tokens);
  expect(result.current.subscriptions).toEqual({
    data: subscriptions,
    loading: false,
    error: summaryFailure,
  });
  expect(result.current.ticket).toEqual({
    data: ticket,
    loading: false,
    error: summaryFailure,
  });
  expect(API.get).toHaveBeenCalledTimes(4);
});

test('refresh aborts the previous run and ignores late results even if transport ignores abort', async () => {
  const first = deferred();
  const second = deferred();
  API.get
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const { result } = renderHook(() =>
    useWorkspaceSummary({ userId: 7, showTokens: true }),
  );
  const firstSignal = API.get.mock.calls[0][1].signal;
  act(() => result.current.refresh());
  expect(firstSignal.aborted).toBe(true);
  expect(API.get.mock.calls[1][1].signal.aborted).toBe(false);
  const latest = { total: 1, items: [{ id: 12, name: 'Latest token' }] };
  await act(async () => second.resolve(success(latest)));
  await act(async () => first.resolve(success(tokens)));
  expect(result.current.tokens).toEqual({
    data: latest,
    loading: false,
    error: null,
  });
});

test('changing accounts masks old data immediately and hiding modules cancels pending loads', async () => {
  const nextAccount = deferred();
  const observed = [];
  const { result, rerender } = renderHook(
    (props) => {
      const summary = useWorkspaceSummary(props);
      observed.push({ userId: props.userId, tokens: summary.tokens.data });
      return summary;
    },
    { initialProps: { userId: 7, showTokens: true } },
  );
  await waitFor(() => expect(result.current.tokens.data).toEqual(tokens));
  API.get.mockReturnValueOnce(nextAccount.promise);
  rerender({ userId: 8, showTokens: true });
  expect(result.current.tokens.data).toBeNull();
  expect(
    observed
      .filter((entry) => entry.userId === 8)
      .every((entry) => entry.tokens === null),
  ).toBe(true);
  const signal = API.get.mock.calls[1][1].signal;
  rerender({ userId: 8, showTokens: false });
  expect(signal.aborted).toBe(true);
  await act(async () => nextAccount.resolve(success(tokens)));
  expect(result.current.tokens).toEqual({
    data: null,
    loading: false,
    error: null,
  });
  expect(API.get).toHaveBeenCalledTimes(2);
});

test('unmount aborts both in-flight endpoints and late failures do not schedule another request', async () => {
  const requests = [deferred(), deferred()];
  API.get
    .mockReturnValueOnce(requests[0].promise)
    .mockReturnValueOnce(requests[1].promise);
  const { unmount } = renderHook(() => useWorkspaceSummary(allVisible));
  const signals = API.get.mock.calls.map(([, config]) => config.signal);
  unmount();
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await act(async () => {
    requests[0].reject(new Error('late token failure'));
    requests[1].reject(new Error('late summary failure'));
  });
  expect(API.get).toHaveBeenCalledTimes(2);
});
