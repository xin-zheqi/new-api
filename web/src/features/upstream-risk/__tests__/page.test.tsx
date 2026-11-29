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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { UpstreamRisk } from '..'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))

afterEach(() => vi.resetAllMocks())

const list = {
  success: true,
  data: {
    recording_enabled: true,
    recorder: { dropped: 0, failed: 0 },
    total: 21,
    items: [
      {
        id: 9,
        created_at: 1795305600,
        request_id: 'request-9',
        username: 'alice',
        user_id: 42,
        token_id: 12,
        token_name: 'teaching',
        channel_id: 7,
        channel_name: 'provider',
        model_name: 'public-model',
        status_code: 400,
        error_code: 'cyber_policy',
      },
    ],
  },
}

test('server recording status displays correctly and pagination requests only the chosen page', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValue({ data: list })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <UpstreamRisk />
    </QueryClientProvider>
  )
  try {
    expect(await screen.findByText('Recording enabled')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('alice')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^2$/ }))
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        expect.stringMatching(/page=2&?/),
        expect.objectContaining({ disableDuplicate: true })
      )
    )
    expect(screen.getByRole('button', { name: /^2$/ })).toHaveAttribute(
      'aria-current',
      'page'
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

test('nonzero recorder counters remain visible after recording is disabled', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      ...list,
      data: {
        ...list.data,
        recording_enabled: false,
        recorder: { dropped: 2, failed: 1 },
      },
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <UpstreamRisk />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByText(
        'Some upstream risk records were not saved on this instance: 2 skipped, 1 failed.'
      )
    ).toBeVisible()
    expect(screen.getByText('Recording disabled')).toBeVisible()
  } finally {
    view.unmount()
    client.clear()
  }
})

test('a failed refresh hides stale records and disables filtered exports', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get)
    .mockResolvedValueOnce({
      data: {
        ...list,
        data: { ...list.data, recorder: { dropped: 1, failed: 0 } },
      },
    })
    .mockRejectedValue(new Error('network unavailable'))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <UpstreamRisk />
    </QueryClientProvider>
  )
  try {
    expect(await screen.findByText('alice')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(
      await screen.findByText('Unable to load upstream risk records')
    ).toBeVisible()
    expect(screen.queryByText('alice')).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        'Some upstream risk records were not saved on this instance: 1 skipped, 0 failed.'
      )
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Download TXT' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Download filtered requests' })
    ).toBeDisabled()
  } finally {
    view.unmount()
    client.clear()
  }
})
