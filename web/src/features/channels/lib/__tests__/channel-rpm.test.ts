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
import { describe, expect, test } from 'vitest'

import { channelSchema } from '../../types'
import {
  CHANNEL_FORM_DEFAULT_VALUES,
  channelFormSchema,
  transformChannelToFormDefaults,
  transformFormDataToCreatePayload,
  transformFormDataToUpdatePayload,
} from '../channel-form'
import { hasAdvancedSettingsErrors } from '../channel-form-errors'

const validValues = {
  ...CHANNEL_FORM_DEFAULT_VALUES,
  name: 'RPM limited channel',
  models: 'model',
}

describe('Channel RPM configuration', () => {
  test.each([undefined, 0, 60, 100000])(
    'limit %s survives create, edit and reload without losing other settings',
    (rpmLimit) => {
      const channel = channelSchema.parse({
        id: 1,
        name: validValues.name,
        type: 1,
        key: '',
        status: 1,
        created_time: 0,
        test_time: 0,
        response_time: 0,
        balance_updated_time: 0,
        models: 'model',
        settings: JSON.stringify({
          rpm_limit: rpmLimit,
          unknown_provider_option: 'preserved',
        }),
      })
      const values = transformChannelToFormDefaults(channel)
      expect(values.rpm_limit).toBe(rpmLimit ?? 0)
      expect(channelFormSchema.safeParse(values).success).toBe(true)
      for (const payload of [
        transformFormDataToCreatePayload(values).channel,
        transformFormDataToUpdatePayload(values, channel.id),
      ]) {
        if (typeof payload.settings !== 'string') {
          throw new Error('Channel settings were not serialized')
        }
        const settings = JSON.parse(payload.settings)
        expect(settings.unknown_provider_option).toBe('preserved')
        if (rpmLimit) expect(settings.rpm_limit).toBe(rpmLimit)
        else expect(settings).not.toHaveProperty('rpm_limit')
        expect(
          transformChannelToFormDefaults({
            ...channel,
            settings: payload.settings,
          }).rpm_limit
        ).toBe(rpmLimit ?? 0)
        expect(payload).not.toHaveProperty('rpm_limit')
      }
    }
  )

  test('disabling a previously saved limit removes only that rule', () => {
    const payload = transformFormDataToUpdatePayload(
      {
        ...validValues,
        settings: JSON.stringify({ rpm_limit: 60, provider_option: true }),
        rpm_limit: 0,
      },
      1
    )
    const settings = JSON.parse(payload.settings as string)
    expect(settings).not.toHaveProperty('rpm_limit')
    expect(settings.provider_option).toBe(true)
  })

  test.each([-1, 0.5, 100001, Number.POSITIVE_INFINITY, Number.NaN, '60'])(
    'invalid limit %s blocks channel submission',
    (rpmLimit) => {
      const result = channelFormSchema.safeParse({
        ...validValues,
        rpm_limit: rpmLimit,
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(
          result.error.issues.some((issue) => issue.path[0] === 'rpm_limit')
        ).toBe(true)
      }
    }
  )

  test('a limit validation error belongs to advanced settings', () => {
    expect(
      hasAdvancedSettingsErrors({ rpm_limit: { message: 'Invalid limit' } })
    ).toBe(true)
  })
})
