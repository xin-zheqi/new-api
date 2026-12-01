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
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import type { ChannelFormValues } from '../lib/channel-form'

export function ChannelRpmSetting(props: { disabled?: boolean }) {
  const { t } = useTranslation()
  const form = useFormContext<ChannelFormValues>()

  return (
    <FormField
      control={form.control}
      name='rpm_limit'
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t('Channel RPM limit')}</FormLabel>
          <FormControl>
            <Input
              {...field}
              type='number'
              min={0}
              max={100000}
              step={1}
              value={field.value ?? 0}
              onChange={(event) => field.onChange(Number(event.target.value))}
              disabled={props.disabled}
            />
          </FormControl>
          <FormDescription>
            {t(
              '0 means unlimited. Counts upstream attempts across all nodes in a rolling 60-second window. Requires Redis.'
            )}
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
