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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { UpstreamRiskFilterForm } from '../filters'

afterEach(() => {
  vi.useRealTimers()
})

test('today preset includes the final second of the selected day when searched', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 23, 12, 30))
  const user = userEvent.setup()
  const apply = vi.fn()
  render(<UpstreamRiskFilterForm initial={{}} busy={false} onApply={apply} />)

  await user.click(screen.getByRole('button', { name: 'Date Range' }))
  await user.click(screen.getByRole('button', { name: 'Today' }))
  expect(apply).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Search' }))

  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith({
      start_timestamp: new Date(2026, 10, 23, 0, 0, 0).getTime() / 1000,
      end_timestamp: new Date(2026, 10, 23, 23, 59, 59).getTime() / 1000,
    })
  )
})

test('filters apply only on search and preserve exact identifiers and trimmed names', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(<UpstreamRiskFilterForm initial={{}} busy={false} onApply={apply} />)
  await user.click(screen.getByRole('button', { name: 'Expand' }))
  await user.type(screen.getByRole('textbox', { name: 'Channel ID' }), '7')
  await user.type(screen.getByRole('textbox', { name: 'Username' }), ' alice ')
  await user.type(
    screen.getByRole('textbox', { name: 'Token Name' }),
    ' teaching '
  )
  await user.type(screen.getByRole('textbox', { name: 'Model' }), ' gpt-risk ')
  await user.type(screen.getByRole('textbox', { name: /^IP$/ }), '192.0.2.42')
  expect(apply).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith({
      channel_id: 7,
      username: 'alice',
      token_name: 'teaching',
      model_name: 'gpt-risk',
      client_ip: '192.0.2.42',
    })
  )
})

test('negative identifiers and inverted dates cannot be submitted', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(<UpstreamRiskFilterForm initial={{}} busy={false} onApply={apply} />)
  await user.click(screen.getByRole('button', { name: 'Expand' }))
  const id = screen.getByRole('textbox', { name: 'Channel ID' })
  await user.type(id, '-1')
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText('Enter a positive ID')).toBeVisible()
  expect(apply).not.toHaveBeenCalled()
  await user.clear(id)
  await user.click(screen.getByRole('button', { name: 'Date Range' }))
  fireEvent.change(screen.getByLabelText('Start Time'), {
    target: { value: '2026-11-22T14:00' },
  })
  fireEvent.change(screen.getByLabelText('End Time'), {
    target: { value: '2026-11-22T13:00' },
  })
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(
    await screen.findByText('End time must not be before start time')
  ).toBeVisible()
  expect(apply).not.toHaveBeenCalled()
})

test('reset clears the initial date and applies an unrestricted filter', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(
    <UpstreamRiskFilterForm
      initial={{ start_timestamp: 1795305600 }}
      busy={false}
      onApply={apply}
    />
  )
  expect(
    screen.queryByRole('button', { name: 'Date Range' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(screen.getByRole('button', { name: 'Date Range' })).toBeVisible()
  expect(apply).toHaveBeenCalledWith({})
})

test('query in progress disables both apply and reset actions', () => {
  render(<UpstreamRiskFilterForm initial={{}} busy onApply={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
})

test('advanced filters stay collapsed until requested and retain values across collapse', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(<UpstreamRiskFilterForm initial={{}} busy={false} onApply={apply} />)

  expect(screen.getByRole('button', { name: 'Date Range' })).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Model' })).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Token Name' })).toBeVisible()
  expect(
    screen.queryByRole('textbox', { name: 'Channel ID' })
  ).not.toBeInTheDocument()
  const expand = screen.getByRole('button', { name: 'Expand' })
  expect(expand).toHaveAttribute('aria-expanded', 'false')
  await user.click(expand)
  for (const name of ['User ID', 'Token ID', 'Node Name']) {
    expect(screen.queryByRole('textbox', { name })).not.toBeInTheDocument()
  }
  await user.type(screen.getByRole('textbox', { name: 'Channel ID' }), '7')
  await user.click(screen.getByRole('button', { name: /^Collapse/ }))
  expect(
    screen.queryByRole('textbox', { name: 'Channel ID' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() => expect(apply).toHaveBeenCalledWith({ channel_id: 7 }))
  await user.click(screen.getByRole('button', { name: /^Expand/ }))
  expect(screen.getByRole('textbox', { name: 'Channel ID' })).toHaveValue('7')
})

test('search reveals validation errors in collapsed advanced filters', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(<UpstreamRiskFilterForm initial={{}} busy={false} onApply={apply} />)
  await user.click(screen.getByRole('button', { name: 'Expand' }))
  await user.type(screen.getByRole('textbox', { name: 'Channel ID' }), '-1')
  await user.click(screen.getByRole('button', { name: /^Collapse/ }))
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText('Enter a positive ID')).toBeVisible()
  expect(screen.getByRole('button', { name: /^Collapse/ })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(apply).not.toHaveBeenCalled()
})
