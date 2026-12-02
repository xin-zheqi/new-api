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
import { ChannelURLSetting } from '../channel-url-setting'

function Fixture(props: {
  disabled?: boolean
  onSave: (setting: string) => void
}) {
  const form = useForm<ChannelFormValues>({
    resolver: zodResolver(channelFormSchema),
    defaultValues: {
      ...CHANNEL_FORM_DEFAULT_VALUES,
      name: 'URL fixture',
      models: 'model',
      base_url: 'https://primary.example.com',
    },
  })
  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit((value) =>
          props.onSave(
            transformFormDataToUpdatePayload(value, 1).setting as string
          )
        )}
      >
        <ChannelURLSetting disabled={props.disabled} />
        <button type='submit'>Save</button>
      </form>
    </Form>
  )
}

test('adding an alternative exposes strategy selection and removing it restores the single-URL fast path', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  render(<Fixture onSave={onSave} />)
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add URL' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Alternative URL 1' }),
    'https://alt.example.com'
  )
  expect(
    screen.getByRole('combobox', { name: 'URL selection strategy' })
  ).toHaveTextContent('Random')
  await user.click(
    screen.getByRole('combobox', { name: 'URL selection strategy' })
  )
  await user.click(screen.getByRole('option', { name: 'Lowest latency' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  expect(JSON.parse(onSave.mock.calls[0][0]).base_urls).toEqual([
    'https://alt.example.com',
  ])
  expect(JSON.parse(onSave.mock.calls[0][0]).base_url_strategy).toBe('latency')
  await user.click(screen.getByRole('button', { name: 'Remove URL 1' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
  expect(JSON.parse(onSave.mock.calls[1][0])).not.toHaveProperty('base_urls')
})

test('invalid URL displays field validation and prevents submission', async () => {
  const onSave = vi.fn()
  render(<Fixture onSave={onSave} />)
  fireEvent.click(screen.getByRole('button', { name: 'Add URL' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Alternative URL 1' }), {
    target: { value: 'https://user:secret@example.com' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText(
      'Enter an HTTP(S) URL without credentials, query parameters or fragments.'
    )
  ).toBeVisible()
  expect(
    screen.getByRole('textbox', { name: 'Alternative URL 1' })
  ).toHaveAttribute('aria-invalid', 'true')
  expect(onSave).not.toHaveBeenCalled()
})

test('locked configuration prevents adding alternative entrances', () => {
  render(<Fixture disabled onSave={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Add URL' })).toBeDisabled()
})
