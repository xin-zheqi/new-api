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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { handleBatchEnable } from '../../lib/channel-actions'
import { channelSchema, type Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { DataTableRowActions } from '../data-table-row-actions'

function Actions(props: { channel: Channel }) {
  const table = useReactTable({
    data: [props.channel],
    columns: [],
    getCoreRowModel: getCoreRowModel(),
  })
  return <DataTableRowActions row={table.getRowModel().rows[0]} />
}

function renderActions(rpmLimited: boolean) {
  const channel = channelSchema.parse({
    id: 41,
    type: 1,
    key: '',
    name: 'RPM fixture',
    status: 1,
    rpm_limited: rpmLimited,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
  })
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <ChannelsProvider>
        <Actions channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  return invalidate
}

test('enabling a saturated channel resets the window while manual disable remains available', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: false },
  })
  const invalidate = renderActions(true)
  await user.click(screen.getByRole('button', { name: 'Enable' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/41/status',
      { status: 1 },
      expect.any(Object)
    )
  )
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['channels', 'list'] })
  await user.click(screen.getByRole('button', { name: 'Open menu' }))
  await user.click(screen.getByRole('menuitem', { name: 'Disable' }))
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/channel/41/status',
      { status: 2 },
      expect.any(Object)
    )
  )
})

test('an ordinary enabled channel keeps its disable action', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  renderActions(false)
  expect(
    screen.queryByRole('button', { name: 'Enable' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Disable' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/channel/41/status',
      { status: 2 },
      expect.any(Object)
    )
  )
})

test('a rejected RPM reset reports failure and does not claim a refreshed state', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Reset unavailable' },
  })
  const error = vi.spyOn(toast, 'error')
  const invalidate = renderActions(true)
  await user.click(screen.getByRole('button', { name: 'Enable' }))
  await waitFor(() => expect(error).toHaveBeenCalledWith('Reset unavailable'))
  expect(invalidate).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Enable' })).toBeEnabled()
})

test('batch enabling already-enabled channels reports successful RPM resets', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: 0, succeeded: 2 },
  })
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const onSuccess = vi.fn()
  await handleBatchEnable([41, 42], client, onSuccess)
  expect(post).toHaveBeenCalledWith(
    '/api/channel/status/batch',
    { ids: [41, 42], status: 1 },
    expect.any(Object)
  )
  expect(success).toHaveBeenCalledWith('2 channel(s) enabled')
  expect(error).not.toHaveBeenCalled()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['channels', 'list'] })
  expect(onSuccess).toHaveBeenCalledOnce()
})

test.each([
  {
    name: 'older server count',
    response: { success: true, data: 2 },
    enabled: 2,
    failed: 0,
  },
  {
    name: 'partially successful RPM resets',
    response: { success: true, data: 0, succeeded: 1 },
    enabled: 1,
    failed: 1,
  },
  {
    name: 'explicit zero successes',
    response: { success: true, data: 2, succeeded: 0 },
    enabled: 0,
    failed: 2,
  },
])('batch enable reports $name accurately', async (fixture) => {
  vi.spyOn(api, 'post').mockResolvedValue({ data: fixture.response })
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const onSuccess = vi.fn()

  await handleBatchEnable([41, 42], client, onSuccess)

  if (fixture.enabled > 0) {
    expect(success).toHaveBeenCalledWith(
      `${fixture.enabled} channel(s) enabled`
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['channels', 'list'] })
    expect(onSuccess).toHaveBeenCalledOnce()
  } else {
    expect(success).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
  }
  if (fixture.failed > 0) {
    expect(error).toHaveBeenCalledWith(
      `${fixture.failed} channel(s) failed to enable`
    )
  } else {
    expect(error).not.toHaveBeenCalled()
  }
})

test('failed batch RPM resets do not claim enabled channels or refresh the list', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Reset unavailable' },
  })
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  await handleBatchEnable([41], client)
  expect(error).toHaveBeenCalledWith('Reset unavailable')
  expect(success).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
})
