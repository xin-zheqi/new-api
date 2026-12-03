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
import React, { StrictMode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../../helpers/api';
import { UserContext } from '../../../../context/User';
import ChannelURLStatus, {
  ChannelURLStatusPanel,
  ChannelURLStatusProvider,
} from '../ChannelURLStatus';

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);
afterEach(cleanup);
const snapshot = {
  node: 'hk',
  strategy: 'latency',
  pending: false,
  updated_at: 1733100000,
  preferred_url: 'https://primary.example.com',
  nodes: [{ id: 'hk', name: 'Hong Kong', current: true, online: true }],
  urls: [
    {
      url: 'https://primary.example.com',
      latency_ms: 12,
      checked_at: Math.floor(Date.now() / 1000),
      status: 'reachable',
    },
  ],
};

test('switching the table layout keeps an open inspection, and losing permission hides it', async () => {
  const get = vi
    .spyOn(API, 'get')
    .mockResolvedValue({ data: { success: true, data: snapshot } });
  const channel = {
    id: 42,
    name: 'Research',
    setting: JSON.stringify({ base_urls: ['https://alternate.example.com'] }),
  };
  const tree = (showRow, sensitive) => (
    <UserContext.Provider
      value={[
        {
          user: {
            role: 10,
            permissions: {
              admin_permissions: {
                channel: { read: true, sensitive_write: sensitive },
              },
            },
          },
        },
        vi.fn(),
      ]}
    >
      <ChannelURLStatusProvider>
        {showRow && <ChannelURLStatus channel={channel} />}
      </ChannelURLStatusProvider>
    </UserContext.Provider>
  );
  const view = render(tree(true, true));
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'URL routes' }));
  expect(await screen.findByText('12 ms')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' }),
  ).toBeDisabled();
  view.rerender(tree(false, true));
  expect(screen.getByText('12 ms')).toBeVisible();
  view.rerender(tree(true, false));
  expect(screen.queryByText('12 ms')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'URL routes' }),
  ).not.toBeInTheDocument();
});

test('opening reads cached node status and measuring one URL queues only that URL', async () => {
  vi.spyOn(API, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  });
  const post = vi
    .spyOn(API, 'post')
    .mockResolvedValue({ data: { success: true, data: snapshot } });
  render(<ChannelURLStatusPanel channelId={42} canRefresh />);
  expect(await screen.findByText('Preferred on this node')).toBeVisible();
  expect(screen.getByText('12 ms')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Measure URL 1' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/channel/42/endpoints/refresh', {
      url: 'https://primary.example.com',
    }),
  );
});

test('random routes mark the last selected entrance without claiming a preferred route', async () => {
  vi.spyOn(API, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...snapshot,
        strategy: 'random',
        last_used_url: snapshot.urls[0].url,
      },
    },
  });
  render(<ChannelURLStatusPanel channelId={42} canRefresh={false} />);
  expect(await screen.findByText('Last selected on this node')).toBeVisible();
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' }),
  ).toBeDisabled();
});

test('an offline node error is visible and does not queue a probe', async () => {
  vi.spyOn(API, 'get').mockRejectedValue(new Error('Node is offline'));
  const post = vi.spyOn(API, 'post');
  render(<ChannelURLStatusPanel channelId={42} canRefresh />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Node is offline');
  expect(post).not.toHaveBeenCalled();
});

test('remote failures preserve node selection, and failed probes have no HTTP latency', async () => {
  const local = {
    ...snapshot,
    nodes: [
      ...snapshot.nodes,
      { id: 'sh', name: 'Shanghai', current: false, online: true },
    ],
    urls: [
      {
        ...snapshot.urls[0],
        status: 'unreachable',
        error: 'timeout',
        latency_ms: 3000,
      },
    ],
  };
  vi.spyOn(API, 'get').mockImplementation(async (_path, config) => {
    if (config?.params?.node === 'sh') throw new Error('Remote unavailable');
    return { data: { success: true, data: local } };
  });
  const post = vi.spyOn(API, 'post');
  render(<ChannelURLStatusPanel channelId={42} canRefresh />);
  expect(await screen.findByText('Probe timed out')).toBeVisible();
  expect(screen.getByText('—')).toBeVisible();
  expect(screen.queryByText('3000 ms')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox', { name: 'Service node' }));
  fireEvent.click(await screen.findByRole('option', { name: /Shanghai/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Remote unavailable',
  );
  expect(screen.queryByText('Probe timed out')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole('combobox', { name: 'Service node' }));
  fireEvent.click(await screen.findByRole('option', { name: /Hong Kong/ }));
  expect(await screen.findByText('Probe timed out')).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

test('a canceled panel mount does not poison the next status read', async () => {
  const originalAdapter = API.defaults.adapter;
  API.defaults.adapter = async (config) => ({
    config,
    status: 200,
    statusText: 'OK',
    headers: {},
    data: { success: true, data: snapshot },
  });
  try {
    render(
      <StrictMode>
        <ChannelURLStatusPanel channelId={42} canRefresh />
      </StrictMode>,
    );
    expect(await screen.findByText('Preferred on this node')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  } finally {
    API.defaults.adapter = originalAdapter;
  }
});

test('one service node is a label and the saved channel strategy applies without probing', async () => {
  let strategy = 'latency';
  vi.spyOn(API, 'get').mockImplementation(async () => ({
    data: { success: true, data: { ...snapshot, strategy } },
  }));
  const put = vi.spyOn(API, 'put').mockImplementation(async () => {
    strategy = 'round_robin';
    return { data: { success: true, data: { strategy } } };
  });
  const post = vi.spyOn(API, 'post');
  render(<ChannelURLStatusPanel channelId={42} canRefresh canEdit />);
  expect(await screen.findByText('Hong Kong')).toBeVisible();
  expect(
    screen.queryByRole('combobox', { name: 'Service node' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Round robin' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Round robin' })).toHaveAttribute(
      'aria-pressed',
      'true',
    ),
  );
  expect(put.mock.calls[0].slice(0, 2)).toEqual([
    '/api/channel/42/endpoints/strategy',
    { strategy: 'round_robin' },
  ]);
  expect(post).not.toHaveBeenCalled();
});

test('a refused strategy change leaves the confirmed strategy selected', async () => {
  vi.spyOn(API, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  });
  vi.spyOn(API, 'put').mockResolvedValue({
    data: { success: false, message: 'Permission denied' },
  });
  render(<ChannelURLStatusPanel channelId={42} canRefresh canEdit />);
  fireEvent.click(await screen.findByRole('button', { name: 'Round robin' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Permission denied',
  );
  expect(
    screen.getByRole('button', { name: 'Lowest latency' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('a failed reread hides old measurements until the same node responds again', async () => {
  const response = { data: { success: true, data: snapshot } };
  const get = vi.spyOn(API, 'get').mockResolvedValue(response);
  render(<ChannelURLStatusPanel channelId={42} canRefresh canEdit />);
  expect(await screen.findByText('12 ms')).toBeVisible();
  get.mockRejectedValueOnce(new Error('Node unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Node unavailable',
  );
  expect(screen.queryByText('12 ms')).not.toBeInTheDocument();
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' }),
  ).toBeDisabled();
  expect(screen.getByText('Hong Kong')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  expect(await screen.findByText('12 ms')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('the comparison has labelled columns and a single-route action for each address', async () => {
  vi.spyOn(API, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  });
  render(<ChannelURLStatusPanel channelId={42} canRefresh canEdit />);
  const table = await screen.findByRole('table', { name: 'URL routes' });
  expect(
    within(table).getByRole('columnheader', { name: 'Status' }),
  ).toBeVisible();
  const row = within(table).getByRole('row', { name: /primary\.example\.com/ });
  expect(
    within(row).getByRole('button', { name: 'Measure URL 1' }),
  ).toBeVisible();
  expect(within(row).getByText('12 ms')).toBeVisible();
});
