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
import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { CompactDateTimeRangePicker } from '@/features/usage-logs/components/compact-date-time-range-picker'
import { cn } from '@/lib/utils'

import type { UpstreamRiskFilters } from './types'

const numericFilter = z
  .string()
  .refine(
    (value) =>
      value === '' ||
      (/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))),
    'Enter a positive ID'
  )
const filterSchema = z
  .object({
    start: z.string(),
    end: z.string(),
    username: z.string().max(191),
    token_name: z.string().max(191),
    channel_id: numericFilter,
    model: z.string().max(191),
    request_id: z.string().max(128),
    client_ip: z.string().max(64),
  })
  .refine(
    (values) =>
      !values.start ||
      !values.end ||
      new Date(values.start) <= new Date(values.end),
    {
      path: ['end'],
      message: 'End time must not be before start time',
    }
  )
type FilterInput = z.infer<typeof filterSchema>

const primaryFields = [
  { name: 'model', label: 'Model', maxLength: 191 },
  { name: 'token_name', label: 'Token Name', maxLength: 191 },
  { name: 'username', label: 'Username', maxLength: 191 },
] as const
const advancedFields = [
  { name: 'channel_id', label: 'Channel ID', numeric: true, maxLength: 16 },
  { name: 'request_id', label: 'Request ID', numeric: false, maxLength: 128 },
  { name: 'client_ip', label: 'IP', numeric: false, maxLength: 64 },
] as const

export function UpstreamRiskFilterForm(props: {
  initial: UpstreamRiskFilters
  onApply: (filters: UpstreamRiskFilters) => void
  busy: boolean
}) {
  const { t } = useTranslation()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const advancedId = useId()
  const form = useForm<FilterInput>({
    resolver: zodResolver(filterSchema),
    defaultValues: {
      start: props.initial.start_timestamp
        ? new Date(props.initial.start_timestamp * 1000).toISOString()
        : '',
      end: '',
      username: '',
      token_name: '',
      channel_id: '',
      model: '',
      request_id: '',
      client_ip: '',
    },
  })
  const [start, end] = useWatch({
    control: form.control,
    name: ['start', 'end'],
  })
  const advancedValues = useWatch({
    control: form.control,
    name: advancedFields.map((field) => field.name),
  })
  const advancedCount = advancedValues.filter((value) => value.trim()).length
  const submit = (input: FilterInput) => {
    const values: UpstreamRiskFilters = {}
    if (input.start) {
      values.start_timestamp = Math.floor(
        new Date(input.start).getTime() / 1000
      )
    }
    if (input.end) {
      values.end_timestamp = Math.floor(new Date(input.end).getTime() / 1000)
    }
    for (const key of [
      'username',
      'token_name',
      'model',
      'request_id',
      'client_ip',
    ] as const) {
      if (input[key].trim()) {
        if (key === 'model') values.model_name = input[key].trim()
        else values[key] = input[key].trim()
      }
    }
    if (input.channel_id) values.channel_id = Number(input.channel_id)
    props.onApply(values)
  }
  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(submit, (errors) => {
          if (advancedFields.some((field) => errors[field.name])) {
            setAdvancedOpen(true)
          }
        })}
        className='bg-card/50 rounded-lg border p-2.5 sm:p-3'
      >
        <div className='flex flex-wrap items-start gap-2'>
          <div className='grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]'>
            <div className='min-w-0 sm:col-span-2'>
              <CompactDateTimeRangePicker
                start={start ? new Date(start) : undefined}
                end={end ? new Date(end) : undefined}
                onChange={(range) => {
                  const options = {
                    shouldDirty: true,
                    shouldValidate: form.formState.isSubmitted,
                  }
                  // Preserve preset boundaries, including the day's final second.
                  form.setValue(
                    'start',
                    range.start?.toISOString() ?? '',
                    options
                  )
                  form.setValue('end', range.end?.toISOString() ?? '', options)
                }}
              />
              {form.formState.errors.end?.message && (
                <p role='alert' className='text-destructive mt-1 text-sm'>
                  {t(form.formState.errors.end.message)}
                </p>
              )}
            </div>
            {primaryFields.map((config) => (
              <FormField
                key={config.name}
                control={form.control}
                name={config.name}
                render={({ field }) => (
                  <FormItem className='min-w-0'>
                    <FormLabel className='sr-only'>{t(config.label)}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        className='h-8 min-w-0 text-sm leading-5'
                        placeholder={t(config.label)}
                        maxLength={config.maxLength}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
          </div>
          <Button
            type='button'
            variant='ghost'
            onClick={() => setAdvancedOpen((open) => !open)}
            aria-controls={advancedId}
            aria-expanded={advancedOpen}
            className='text-muted-foreground hover:text-foreground shrink-0 gap-1 px-2'
          >
            {advancedOpen ? t('Collapse') : t('Expand')}
            {advancedCount > 0 && (
              <Badge className='ml-0.5 size-5 justify-center p-0 text-[10px]'>
                {advancedCount}
              </Badge>
            )}
            <ChevronDown
              aria-hidden='true'
              className={cn(
                'size-3.5 transition-transform duration-200',
                advancedOpen && 'rotate-180'
              )}
            />
          </Button>
        </div>
        {advancedOpen && (
          <div
            id={advancedId}
            className='mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]'
          >
            {advancedFields.map((config) => (
              <FormField
                key={config.name}
                control={form.control}
                name={config.name}
                render={({ field }) => (
                  <FormItem className='min-w-0'>
                    <FormLabel className='sr-only'>{t(config.label)}</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        className='h-8 min-w-0 text-sm leading-5'
                        placeholder={t(config.label)}
                        inputMode={config.numeric ? 'numeric' : undefined}
                        maxLength={config.maxLength}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
          </div>
        )}
        <div className='mt-2 flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={props.busy}
            onClick={() => {
              form.reset({
                start: '',
                end: '',
                username: '',
                token_name: '',
                channel_id: '',
                model: '',
                request_id: '',
                client_ip: '',
              })
              props.onApply({})
            }}
          >
            {t('Reset')}
          </Button>
          <Button type='submit' disabled={props.busy}>
            {t('Search')}
          </Button>
        </div>
      </form>
    </Form>
  )
}
