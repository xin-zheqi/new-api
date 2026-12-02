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
import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import type { ChannelFormValues } from '../lib/channel-form'
import { CHANNEL_URL_STRATEGIES, MAX_CHANNEL_URLS } from '../lib/channel-urls'

export function ChannelURLSetting(props: { disabled?: boolean }) {
  const { t } = useTranslation()
  const form = useFormContext<ChannelFormValues>()
  const strategies = Object.entries(CHANNEL_URL_STRATEGIES).map(
    ([value, key]) => ({ value, label: t(key) })
  )
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'base_urls',
  })

  return (
    <section
      className='flex min-w-0 flex-col gap-3 text-[15px]'
      aria-label={t('Alternative URLs')}
    >
      <div className='flex items-center justify-between gap-2'>
        <span className='text-base font-semibold'>{t('Alternative URLs')}</span>
        <Button
          type='button'
          variant='outline'
          className='min-h-10 text-[15px]'
          disabled={props.disabled || fields.length >= MAX_CHANNEL_URLS - 1}
          onClick={() => append({ url: '' })}
        >
          <Plus className='size-4' />
          {t('Add URL')}
        </Button>
      </div>
      {fields.map((row, index) => (
        <div key={row.id} className='flex items-start gap-2'>
          <FormField
            control={form.control}
            name={`base_urls.${index}.url`}
            render={({ field }) => (
              <FormItem className='min-w-0 flex-1'>
                <FormLabel className='text-[15px]'>
                  {t('Alternative URL {{number}}', { number: index + 1 })}
                </FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    className='h-10 text-base md:text-base'
                    inputMode='url'
                    autoCapitalize='none'
                    spellCheck={false}
                    disabled={props.disabled}
                    placeholder='https://api.example.com'
                  />
                </FormControl>
                <FormMessage className='text-[15px]' />
              </FormItem>
            )}
          />
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='mt-7 size-10 shrink-0'
            title={t('Remove URL {{number}}', { number: index + 1 })}
            disabled={props.disabled}
            aria-label={t('Remove URL {{number}}', { number: index + 1 })}
            onClick={() => remove(index)}
          >
            <Trash2 className='size-4' />
          </Button>
        </div>
      ))}
      {fields.length > 0 && (
        <>
          <FormField
            control={form.control}
            name='base_url_strategy'
            render={({ field }) => (
              <FormItem>
                <FormLabel className='text-[15px]'>
                  {t('URL selection strategy')}
                </FormLabel>
                <Select
                  items={strategies}
                  value={field.value || 'random'}
                  onValueChange={field.onChange}
                  disabled={props.disabled}
                >
                  <FormControl>
                    <SelectTrigger className='w-full text-[15px] data-[size=default]:h-10'>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {strategies.map((option) => (
                      <SelectItem
                        className='min-h-9 text-[15px]'
                        key={option.value}
                        value={option.value}
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage className='text-[15px]' />
              </FormItem>
            )}
          />
          <p className='text-muted-foreground leading-normal'>
            {t(
              'Use equivalent entrances of the same upstream with the same credentials and model access.'
            )}
          </p>
        </>
      )}
    </section>
  )
}
