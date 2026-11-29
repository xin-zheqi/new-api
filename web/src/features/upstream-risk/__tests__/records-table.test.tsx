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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { UpstreamRiskTable } from '../records-table'
import type { UpstreamRiskRecord } from '../types'

const record: UpstreamRiskRecord = {
  id: 9,
  created_at: 1795305600,
  request_id: 'request-9',
  user_id: 42,
  username: 'alice',
  token_id: 12,
  token_name: 'teaching',
  channel_id: 7,
  channel_name: 'provider',
  model_name: 'public-model',
  upstream_model_name: 'provider-model',
  endpoint: '/v1/responses',
  status_code: 400,
  error_code: 'cyber_policy',
  error_message: '<img src=x onerror=alert(1)>',
  client_ip: '192.0.2.9',
  node_name: 'node-a',
  capture_complete: true,
}

test('metadata identifies users and tokens by name without internal IDs or node names', () => {
  render(
    <UpstreamRiskTable
      records={[record]}
      downloading={false}
      onDownload={vi.fn()}
    />
  )
  for (const text of [
    'alice',
    'teaching',
    'provider',
    'request-9',
    '192.0.2.9',
  ]) {
    expect(screen.getByText(text)).toBeVisible()
  }
  for (const text of ['#42', '#12', 'node-a']) {
    expect(screen.queryByText(text)).not.toBeInTheDocument()
  }
  expect(screen.getByText('#7')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Response' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  expect(screen.queryByText(record.error_message)).not.toBeInTheDocument()
})

test('keyboard expands the response as plain text and download receives the selected record', async () => {
  const user = userEvent.setup()
  const download = vi.fn()
  render(
    <UpstreamRiskTable
      records={[record]}
      downloading={false}
      onDownload={download}
    />
  )
  await user.tab()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('button', { name: 'Response' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByText(record.error_message)).toBeVisible()
  expect(document.querySelector('img')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Download TXT' }))
  expect(download).toHaveBeenCalledWith(record)
})

test('busy state prevents duplicate or stale record downloads', () => {
  render(
    <UpstreamRiskTable records={[record]} downloading onDownload={vi.fn()} />
  )
  expect(screen.getByRole('button', { name: 'Download TXT' })).toBeDisabled()
})

test('incomplete capture is visible before the administrator downloads a record', () => {
  render(
    <UpstreamRiskTable
      records={[{ ...record, capture_complete: false }]}
      downloading={false}
      onDownload={vi.fn()}
    />
  )
  expect(screen.getByText('Incomplete capture')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Download TXT' })).toBeEnabled()
})

test('an event without an HTTP status is identified as WebSocket', () => {
  render(
    <UpstreamRiskTable
      records={[{ ...record, status_code: 0 }]}
      downloading={false}
      onDownload={vi.fn()}
    />
  )
  expect(screen.getByText('WebSocket')).toBeVisible()
})
