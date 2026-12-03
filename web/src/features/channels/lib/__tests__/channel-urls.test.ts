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
import { expect, test } from 'vitest'

import { channelSchema } from '../../types'
import {
  CHANNEL_FORM_DEFAULT_VALUES,
  channelFormSchema,
  transformChannelToFormDefaults,
  transformFormDataToCreatePayload,
  transformFormDataToUpdatePayload,
} from '../channel-form'

const values = {
  ...CHANNEL_FORM_DEFAULT_VALUES,
  name: 'Equivalent entrances',
  models: 'model',
  base_url: 'https://primary.example.com',
  base_urls: [{ url: ' https://alternate.example.com/prefix/ ' }],
}

test.each(['random', 'round_robin', 'latency'] as const)(
  'saving %s routing preserves URL prefixes and reloads the same configuration',
  (strategy) => {
    const form = { ...values, base_url_strategy: strategy }
    expect(channelFormSchema.safeParse(form).success).toBe(true)
    for (const payload of [
      transformFormDataToCreatePayload(form).channel,
      transformFormDataToUpdatePayload(form, 1),
    ]) {
      const settings = JSON.parse(payload.setting as string)
      expect(settings.base_urls).toEqual([
        'https://alternate.example.com/prefix',
      ])
      expect(settings.base_url_strategy).toBe(strategy)
      const channel = channelSchema.parse({
        ...payload,
        id: 1,
        created_time: 0,
        test_time: 0,
        response_time: 0,
        balance_updated_time: 0,
        key: '',
        status: 1,
        other: '',
        remark: '',
      })
      const reloaded = transformChannelToFormDefaults(channel)
      expect(reloaded.base_urls).toEqual([
        { url: 'https://alternate.example.com/prefix' },
      ])
      expect(reloaded.base_url_strategy).toBe(strategy)
    }
  }
)

test.each([
  { type: 59, base_url: '', base_urls: ['https://alt.example.com'] },
  { base_urls: ['https://primary.example.com/'] },
  { base_urls: ['https://user:password@alt.example.com'] },
  { base_urls: ['https://alt.example.com?key=secret'] },
  { base_urls: ['https://alt.example.com#path'] },
  { base_urls: ['file:///tmp/test'] },
  {
    base_urls: Array.from(
      { length: 16 },
      (_, index) => `https://alt-${index}.example.com`
    ),
  },
])('invalid multi-URL configuration is rejected: %j', (invalid) => {
  expect(
    channelFormSchema.safeParse({
      ...values,
      ...invalid,
      base_urls: invalid.base_urls.map((url) => ({ url })),
    }).success
  ).toBe(false)
})

test('removing alternatives removes routing settings while preserving ordinary channel options', () => {
  const payload = transformFormDataToUpdatePayload(
    {
      ...values,
      base_urls: [],
      base_url_strategy: 'latency',
      reasoning_content_repair: true,
      rpm_limit: 60,
    },
    1
  )
  expect(JSON.parse(payload.setting as string)).not.toHaveProperty('base_urls')
  expect(JSON.parse(payload.setting as string)).not.toHaveProperty(
    'base_url_strategy'
  )
  expect(JSON.parse(payload.setting as string).reasoning_content_repair).toBe(
    true
  )
  expect(JSON.parse(payload.settings as string).rpm_limit).toBe(60)
})

test('changing to an unsupported provider cannot accidentally save the previous multi-URL configuration', () => {
  const payload = transformFormDataToCreatePayload({
    ...values,
    type: 3,
  }).channel
  expect(JSON.parse(payload.setting as string)).not.toHaveProperty('base_urls')
})

test('xAI accepts an alternate entrance alongside its default primary', () => {
  const form = {
    ...values,
    type: 48,
    base_url: '',
    base_url_strategy: 'round_robin' as const,
  }
  expect(channelFormSchema.safeParse(form).success).toBe(true)
  expect(transformFormDataToCreatePayload(form).channel.base_url).toBe(
    'https://api.x.ai'
  )
  expect(transformFormDataToUpdatePayload(form, 1).base_url).toBe(
    'https://api.x.ai'
  )
  expect(
    JSON.parse(transformFormDataToCreatePayload(form).channel.setting as string)
  ).toMatchObject({
    base_urls: ['https://alternate.example.com/prefix'],
    base_url_strategy: 'round_robin',
  })
  expect(
    channelFormSchema.safeParse({
      ...form,
      base_urls: [{ url: 'https://api.x.ai' }],
    }).success
  ).toBe(false)
})
