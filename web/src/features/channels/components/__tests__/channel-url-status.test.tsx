/*
Copyright (C) 2023-2026 QuantumNous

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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { channelSchema, type Channel } from '../../types'
import { ChannelCard } from '../channel-card'
import {
  ChannelURLStatusButton,
  ChannelURLStatusPanel,
  ChannelURLStatusProvider,
} from '../channel-url-status'
import { ChannelsProvider } from '../channels-provider'

const checkedAt = Math.floor(Date.now() / 1000)
const snapshot = {
  node: 'node-hk',
  strategy: 'latency',
  pending: false,
  updated_at: 1733100000,
  preferred_url: 'https://primary.example.com',
  nodes: [{ id: 'node-hk', name: 'Hong Kong', current: true, online: true }],
  urls: [
    {
      url: 'https://primary.example.com',
      latency_ms: 12,
      checked_at: checkedAt,
      status: 'reachable',
    },
    {
      url: 'https://alternate.example.com',
      latency_ms: 25,
      checked_at: checkedAt,
      status: 'redirect',
      http_status: 302,
    },
  ],
}

function Fixture(props: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return (
    <QueryClientProvider client={client}>
      <ChannelURLStatusProvider>{props.children}</ChannelURLStatusProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.useRealTimers()
})

test('closed route dialog performs no queries and a permitted administrator can open cached status', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: snapshot } })
  const post = vi.spyOn(api, 'post')
  render(
    <Fixture>
      <ChannelURLStatusButton
        channel={{
          id: 42,
          name: 'Fixture',
          setting: JSON.stringify({
            base_urls: ['https://alternate.example.com'],
          }),
        }}
      />
    </Fixture>
  )
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'URL routes' }))
  expect(await screen.findByText('Preferred on this node')).toBeVisible()
  expect(screen.getByText('12 ms')).toBeVisible()
  const redirected = screen.getByRole('row', { name: /alternate.example.com/ })
  expect(within(redirected).getByText('Redirect')).toBeVisible()
  expect(within(redirected).getByText('HTTP 302')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})

function RouteCards({ channels }: { channels: Channel[] }) {
  const table = useReactTable({
    data: channels,
    columns: [{ accessorKey: 'id' }],
    getCoreRowModel: getCoreRowModel(),
  })
  return table.getRowModel().rows.map((row) => (
    <section key={row.id} aria-label={row.original.name}>
      <ChannelCard row={row} isSelected={false} />
    </section>
  ))
}

test('card view opens routes for a multi-URL channel and omits the action for a single URL', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true, data: snapshot } })
  const channel = channelSchema.parse({
    id: 42,
    name: 'xAI',
    type: 48,
    key: '',
    status: 1,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    setting: JSON.stringify({ base_urls: ['https://alternate.example.com'] }),
  })
  render(
    <Fixture>
      <ChannelsProvider>
        <RouteCards
          channels={[
            channel,
            { ...channel, id: 43, name: 'Single', setting: '' },
          ]}
        />
      </ChannelsProvider>
    </Fixture>
  )
  expect(
    within(screen.getByRole('region', { name: 'Single' })).queryByRole(
      'button',
      { name: 'URL routes' }
    )
  ).not.toBeInTheDocument()
  expect(get).not.toHaveBeenCalled()
  fireEvent.click(
    within(screen.getByRole('region', { name: 'xAI' })).getByRole('button', {
      name: 'URL routes',
    })
  )
  expect(await screen.findByText('12 ms')).toBeVisible()
})

test('a channel reader without sensitive permission cannot inspect upstream URLs', () => {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'reader',
    role: 10,
    permissions: { admin_permissions: { channel: { read: true } } },
  })
  const get = vi.spyOn(api, 'get')
  render(
    <Fixture>
      <ChannelURLStatusButton
        channel={{
          id: 42,
          name: 'Fixture',
          setting: JSON.stringify({
            base_urls: ['https://alternate.example.com'],
          }),
        }}
      />
    </Fixture>
  )
  expect(
    screen.queryByRole('button', { name: 'URL routes' })
  ).not.toBeInTheDocument()
  expect(get).not.toHaveBeenCalled()
})

test('measuring one URL sends its saved URL and random strategy marks only the last selection', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...snapshot,
        strategy: 'random',
        last_used_url: snapshot.urls[1].url,
      },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: snapshot } })
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh />
    </Fixture>
  )
  expect(await screen.findByText('Last selected on this node')).toBeVisible()
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Measure URL 2' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/channel/42/endpoints/refresh', {
      url: 'https://alternate.example.com',
    })
  )
})

test('pending probe polls cached status only while the panel stays mounted', async () => {
  vi.useFakeTimers()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { ...snapshot, pending: true } },
  })
  const post = vi.spyOn(api, 'post')
  const view = render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh />
    </Fixture>
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(screen.getByText('12 ms')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Measuring…' })).toBeDisabled()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(get.mock.calls.length).toBeGreaterThan(1)
  view.unmount()
  const count = get.mock.calls.length
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(get).toHaveBeenCalledTimes(count)
  expect(post).not.toHaveBeenCalled()
})

test('offline node failure is visible and can be retried without probing upstream', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('Node is offline'))
  const post = vi.spyOn(api, 'post')
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh={false} />
    </Fixture>
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('Node is offline')
  expect(screen.getByRole('button', { name: 'Refresh status' })).toBeEnabled()
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' })
  ).toBeDisabled()
  expect(post).not.toHaveBeenCalled()
})

test('expired measurements and probe failures use readable status text', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...snapshot,
        urls: [
          {
            ...snapshot.urls[0],
            checked_at: checkedAt - 181,
            status: 'unreachable',
            latency_ms: 3000,
            error: 'dns_failed',
          },
        ],
      },
    },
  })
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh />
    </Fixture>
  )
  expect(await screen.findByText('Measurement expired')).toBeVisible()
  expect(screen.getByText('DNS lookup failed')).toBeVisible()
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument()
  expect(screen.queryByText('3000 ms')).not.toBeInTheDocument()
  expect(screen.getByText('—')).toBeVisible()
  expect(screen.queryByText('dns_failed')).not.toBeInTheDocument()
})

test('an offline remote node keeps the selector available without displaying local measurements', async () => {
  const user = userEvent.setup()
  const local = {
    ...snapshot,
    nodes: [
      ...snapshot.nodes,
      { id: 'sh', name: 'Shanghai', current: false, online: true },
    ],
  }
  vi.spyOn(api, 'get').mockImplementation(async (_path, config) => {
    if (config?.params?.node === 'sh') throw new Error('Remote unavailable')
    return { data: { success: true, data: local } }
  })
  const post = vi.spyOn(api, 'post')
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh />
    </Fixture>
  )
  await screen.findByText('12 ms')
  await user.click(screen.getByRole('combobox', { name: 'Service node' }))
  await user.click(await screen.findByRole('option', { name: 'Shanghai' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Remote unavailable'
  )
  expect(screen.queryByText('12 ms')).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' })
  ).toBeDisabled()
  await user.click(screen.getByRole('combobox', { name: 'Service node' }))
  await user.click(await screen.findByRole('option', { name: /Hong Kong/ }))
  expect(await screen.findByText('12 ms')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})

test('one service node is a label and the saved channel strategy applies without probing', async () => {
  let strategy = 'latency'
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: { ...snapshot, strategy } },
  }))
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    strategy = 'round_robin'
    return { data: { success: true, data: { strategy } } }
  })
  const post = vi.spyOn(api, 'post')
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh canEdit />
    </Fixture>
  )
  expect(await screen.findByText('Hong Kong')).toBeVisible()
  expect(
    screen.queryByRole('combobox', { name: 'Service node' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Round robin' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Round robin' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  )
  expect(put.mock.calls[0].slice(0, 2)).toEqual([
    '/api/channel/42/endpoints/strategy',
    { strategy: 'round_robin' },
  ])
  expect(post).not.toHaveBeenCalled()
})

test('a refused strategy change leaves the confirmed strategy selected', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  })
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: false, message: 'Permission denied' },
  })
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh canEdit />
    </Fixture>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Round robin' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Permission denied'
  )
  expect(
    screen.getByRole('button', { name: 'Lowest latency' })
  ).toHaveAttribute('aria-pressed', 'true')
})

test('a failed reread hides old measurements until the same node responds again', async () => {
  const response = { data: { success: true, data: snapshot } }
  const get = vi.spyOn(api, 'get').mockResolvedValue(response)
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh canEdit />
    </Fixture>
  )
  expect(await screen.findByText('12 ms')).toBeVisible()
  get.mockRejectedValueOnce(new Error('Node unavailable'))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Node unavailable')
  expect(screen.queryByText('12 ms')).not.toBeInTheDocument()
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Measure all URLs' })
  ).toBeDisabled()
  expect(screen.getByText('Hong Kong')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
  expect(await screen.findByText('12 ms')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('the comparison has labelled columns and a single-route action for each address', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: snapshot },
  })
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh canEdit />
    </Fixture>
  )
  const table = await screen.findByRole('table', { name: 'URL routes' })
  expect(
    within(table).getByRole('columnheader', { name: 'Status' })
  ).toBeVisible()
  const row = within(table).getByRole('row', { name: /primary\.example\.com/ })
  expect(
    within(row).getByRole('button', { name: 'Measure URL 1' })
  ).toBeVisible()
  expect(within(row).getByText('12 ms')).toBeVisible()
})

test('an idle panel expires the preferred badge without probing or refetching', async () => {
  vi.useFakeTimers()
  const now = new Date('2026-12-02T08:00:00Z')
  vi.setSystemTime(now)
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...snapshot,
        urls: [{ ...snapshot.urls[0], checked_at: now.getTime() / 1000 - 179 }],
      },
    },
  })
  const post = vi.spyOn(api, 'post')
  render(
    <Fixture>
      <ChannelURLStatusPanel channelId={42} canRefresh />
    </Fixture>
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(screen.getByText('Preferred on this node')).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1001)
  })
  expect(screen.queryByText('Preferred on this node')).not.toBeInTheDocument()
  expect(screen.getByText('Measurement expired')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(1)
  expect(post).not.toHaveBeenCalled()
})
