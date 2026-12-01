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
import { zodResolver } from '@hookform/resolvers/zod'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useForm } from 'react-hook-form'
import { expect, test, vi } from 'vitest'

import { Form } from '@/components/ui/form'

import {
  CHANNEL_FORM_DEFAULT_VALUES,
  channelFormSchema,
  transformFormDataToUpdatePayload,
  type ChannelFormValues,
} from '../../lib/channel-form'
import { ChannelRpmSetting } from '../channel-rpm-setting'

function SettingsForm(props: {
  disabled?: boolean
  limit?: number
  onSave: (value: string) => void
}) {
  const form = useForm<ChannelFormValues>({
    resolver: zodResolver(channelFormSchema),
    defaultValues: {
      ...CHANNEL_FORM_DEFAULT_VALUES,
      name: 'Fixture',
      models: 'model',
      rpm_limit: props.limit ?? 0,
    },
  })
  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit((values) =>
          props.onSave(
            transformFormDataToUpdatePayload(values, 1).settings as string
          )
        )}
      >
        <ChannelRpmSetting disabled={props.disabled} />
        <button type='submit'>Save</button>
      </form>
    </Form>
  )
}

test('the accessible RPM field saves a limit and can return to unlimited', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  render(<SettingsForm onSave={onSave} />)
  const input = screen.getByRole('spinbutton', { name: 'Channel RPM limit' })
  expect(input).toHaveValue(0)
  await user.clear(input)
  await user.type(input, '60')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  expect(JSON.parse(onSave.mock.calls[0][0]).rpm_limit).toBe(60)
  await user.clear(input)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
  expect(JSON.parse(onSave.mock.calls[1][0])).not.toHaveProperty('rpm_limit')
})

test('a fractional RPM shows validation and does not submit', async () => {
  const onSave = vi.fn()
  render(<SettingsForm onSave={onSave} />)
  const input = screen.getByRole('spinbutton', { name: 'Channel RPM limit' })
  fireEvent.change(input, { target: { value: '1.5' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText(
      'Channel RPM limit must be an integer between 0 and 100000.'
    )
  ).toBeVisible()
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(onSave).not.toHaveBeenCalled()
})

test('locked settings expose the saved limit without allowing changes', async () => {
  const user = userEvent.setup()
  render(<SettingsForm disabled limit={60} onSave={vi.fn()} />)
  const input = screen.getByRole('spinbutton', { name: 'Channel RPM limit' })
  expect(input).toBeDisabled()
  await user.type(input, '1')
  expect(input).toHaveValue(60)
})
