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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import {
  ChannelURLStatusButton,
  ChannelURLStatusPanel,
  ChannelURLStatusProvider,
} from '../channel-url-status'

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
  expect(screen.getByText('Redirect · HTTP 302')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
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
