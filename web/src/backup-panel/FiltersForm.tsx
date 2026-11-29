import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'

import { initialFilters, filterSchema, type Filters } from './filters'

export function FiltersForm(props: {
  onApply: (filters: Filters) => void
  hosts: string[]
  nodes: string[]
  tags: string[]
  initial: Filters
}) {
  const { t } = useTranslation()
  const form = useForm<Filters>({
    resolver: zodResolver(filterSchema),
    defaultValues: props.initial,
  })
  return (
    <form onSubmit={form.handleSubmit(props.onApply)} className='border-b p-4'>
      <FieldGroup className='grid grid-cols-2 items-end gap-3 md:grid-cols-[1.3fr_1fr_1fr_auto_auto]'>
        <Field className='col-span-2 gap-1.5 md:col-span-1'>
          <FieldLabel htmlFor='snapshot-search'>
            {t('Search backups')}
          </FieldLabel>
          <Input
            id='snapshot-search'
            placeholder={t('Snapshot ID, host, tag or path')}
            title={t(
              'Queries cover up to 31 days. Enter a full snapshot ID to look up any date.'
            )}
            {...form.register('q')}
          />
        </Field>
        <Field className='gap-1.5'>
          <FieldLabel htmlFor='filter-from'>{t('Captured after')}</FieldLabel>
          <Input
            id='filter-from'
            type='datetime-local'
            {...form.register('from')}
          />
        </Field>
        <Field className='gap-1.5'>
          <FieldLabel htmlFor='filter-to'>{t('Captured before')}</FieldLabel>
          <Input
            id='filter-to'
            type='datetime-local'
            title={t('Leave the end time empty to include new backups.')}
            {...form.register('to')}
          />
        </Field>
        <Button type='submit'>{t('Apply filters')}</Button>
        <Button
          type='button'
          variant='outline'
          onClick={() => {
            const values = initialFilters()
            form.reset(values)
            props.onApply(values)
          }}
        >
          {t('Reset')}
        </Button>
      </FieldGroup>
      <details className='mt-3'>
        <summary className='text-muted-foreground w-fit cursor-pointer text-xs font-medium'>
          {t('Advanced filters')}
        </summary>
        <FieldGroup className='mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5'>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-host'>{t('Host')}</FieldLabel>
            <NativeSelect
              id='filter-host'
              className='w-full'
              {...form.register('host')}
            >
              <option value=''>{t('All hosts')}</option>
              {props.hosts.map((host) => (
                <option key={host} value={host}>
                  {host}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-tag'>{t('Tag')}</FieldLabel>
            <NativeSelect
              id='filter-tag'
              className='w-full'
              {...form.register('tag')}
            >
              <option value=''>{t('All tags')}</option>
              {props.tags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-node'>{t('Node')}</FieldLabel>
            <NativeSelect
              id='filter-node'
              className='w-full'
              {...form.register('node')}
            >
              <option value=''>{t('All nodes')}</option>
              {props.nodes.map((node) => (
                <option key={node} value={node}>
                  {node}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-path'>{t('Path contains')}</FieldLabel>
            <Input id='filter-path' {...form.register('path')} />
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-min-size'>
              {t('Minimum size (MiB)')}
            </FieldLabel>
            <Input
              id='filter-min-size'
              type='number'
              min='0'
              step='any'
              {...form.register('min_bytes')}
            />
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-max-size'>
              {t('Maximum size (MiB)')}
            </FieldLabel>
            <Input
              id='filter-max-size'
              type='number'
              min='0'
              step='any'
              {...form.register('max_bytes')}
            />
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-min-duration'>
              {t('Minimum duration (seconds)')}
            </FieldLabel>
            <Input
              id='filter-min-duration'
              type='number'
              min='0'
              step='any'
              {...form.register('min_duration')}
            />
          </Field>
          <Field className='gap-1.5'>
            <FieldLabel htmlFor='filter-max-duration'>
              {t('Maximum duration (seconds)')}
            </FieldLabel>
            <Input
              id='filter-max-duration'
              type='number'
              min='0'
              step='any'
              {...form.register('max_duration')}
            />
          </Field>
        </FieldGroup>
        <p className='text-muted-foreground mt-3 text-xs'>
          {t(
            'Queries cover up to 31 days. Enter a full snapshot ID to look up any date.'
          )}
        </p>
      </details>
      {Object.keys(form.formState.errors).length > 0 && (
        <p role='alert' className='text-destructive mt-3 text-sm'>
          {t(
            'Check the filter values. Minimum values must not exceed maximum values.'
          )}{' '}
          {t(
            'Choose a valid range of up to 31 days, or enter a full snapshot ID.'
          )}
        </p>
      )}
    </form>
  )
}
