import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import { formatTime, panelApi, readSession } from './api'
import { initialFilters, filterParams, type Filters } from './filters'
import { FiltersForm } from './FiltersForm'
import { Login } from './Login'
import { SnapshotDialog } from './SnapshotDialog'
import { SnapshotTable } from './SnapshotTable'
import { StatusOverview } from './StatusOverview'
import type { PanelStatus, SnapshotKind, SnapshotPage } from './types'

export function App() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const session = useQuery({
    queryKey: ['panel', 'session'],
    queryFn: readSession,
    refetchInterval: 60_000,
  })
  useEffect(() => {
    const expire = () => {
      client.setQueryData(['panel', 'session'], null)
      void client.cancelQueries({
        predicate: (query) => query.queryKey[1] !== 'session',
      })
      client.removeQueries({
        predicate: (query) => query.queryKey[1] !== 'session',
      })
    }
    window.addEventListener('panel-session-expired', expire)
    return () => window.removeEventListener('panel-session-expired', expire)
  }, [client])
  if (session.isPending) {
    return (
      <main className='grid min-h-svh place-items-center'>
        <p role='status'>{t('Loading…')}</p>
      </main>
    )
  }
  if (session.isError) {
    return (
      <main className='grid min-h-svh place-items-center p-6'>
        <div role='alert'>
          <p>{t('Unable to reach the management panel.')}</p>
          <Button className='mt-4' onClick={() => session.refetch()}>
            {t('Retry')}
          </Button>
        </div>
      </main>
    )
  }
  if (!session.data) return <Login />
  return <Dashboard username={session.data.username} />
}

function Dashboard(props: { username: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [kind, setKind] = useState<SnapshotKind | 'all'>('all')
  const [filters, setFilters] = useState<Filters>(initialFilters)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [sort, setSort] = useState('time')
  const [order, setOrder] = useState('desc')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const status = useQuery({
    queryKey: ['panel', 'status'],
    queryFn: async ({ signal }) =>
      (await panelApi.get<PanelStatus>('/status', { signal })).data,
    refetchInterval: 15_000,
  })
  const snapshots = useQuery({
    queryKey: [
      'panel',
      'snapshots',
      { kind, filters, page, pageSize, sort, order },
    ],
    queryFn: async ({ signal }) =>
      (
        await panelApi.get<SnapshotPage>('/snapshots', {
          signal,
          timeout: 125_000,
          params: {
            ...filterParams(filters),
            kind,
            page,
            page_size: pageSize,
            sort,
            order,
          },
        })
      ).data,
    placeholderData: keepPreviousData,
  })
  const logout = useMutation({
    mutationFn: () => panelApi.post('/logout', {}),
    onSuccess: async () => {
      await client.cancelQueries()
      client.setQueryData(['panel', 'session'], null)
      client.removeQueries({
        predicate: (query) => query.queryKey[1] !== 'session',
      })
    },
  })
  const catalog = snapshots.data?.catalog
  const count = catalog?.total ?? 0
  let listError = t(
    'Could not load the backup list. Check your connection and retry.'
  )
  if (axios.isAxiosError(snapshots.error)) {
    if (snapshots.error.response?.status === 400) {
      listError = t('Narrow the date range or search for a full snapshot ID.')
    } else if (snapshots.error.response?.status === 503) {
      listError = t(
        'Backup lookup is unavailable. Check the backup service and repository access, then retry.'
      )
    }
  }
  return (
    <div className='min-h-svh'>
      <header className='bg-card border-b'>
        <div className='mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8'>
          <div className='flex items-center gap-3'>
            <span
              className='bg-primary text-primary-foreground grid size-9 place-items-center rounded-lg text-lg font-bold'
              aria-hidden='true'
            >
              N
            </span>
            <div>
              <p className='text-sm font-semibold'>New API</p>
              <p className='text-muted-foreground text-xs'>
                {t('Backup operations')}
              </p>
            </div>
          </div>
          <div className='flex items-center gap-3 text-sm'>
            <span className='text-muted-foreground rounded-full border px-2.5 py-1 text-xs'>
              {t('Read-only')}
            </span>
            <span className='text-muted-foreground max-w-40 truncate'>
              {props.username}
            </span>
            <Button
              variant='ghost'
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              {t('Sign out')}
            </Button>
          </div>
        </div>
      </header>
      <main className='mx-auto grid max-w-screen-2xl gap-4 px-4 py-5 sm:px-8'>
        <div className='flex flex-wrap items-end justify-between gap-4'>
          <h1 className='text-2xl font-semibold tracking-tight'>
            {t('Services & backups')}
          </h1>
          <Button
            variant='outline'
            disabled={status.isFetching || snapshots.isFetching}
            onClick={() => {
              void client.invalidateQueries({ queryKey: ['panel', 'status'] })
              void client.invalidateQueries({
                queryKey: ['panel', 'snapshots'],
              })
            }}
          >
            {t('Refresh view')}
          </Button>
        </div>
        {logout.isError && (
          <p role='alert' className='text-destructive text-sm'>
            {t('Sign-out failed. Please try again.')}
          </p>
        )}
        {status.isError && (
          <p
            role='alert'
            className='rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900'
          >
            {t(
              'Service status could not be refreshed. Displayed information may be outdated.'
            )}
          </p>
        )}
        {status.isPending && (
          <div
            role='status'
            className='panel-surface text-muted-foreground p-8'
          >
            {t('Checking service status…')}
          </div>
        )}
        {status.data && <StatusOverview status={status.data} />}
        <section
          aria-label={t('Backup summary')}
          className='panel-surface grid grid-cols-3 divide-x'
        >
          <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-3'>
            <p className='panel-label'>
              {t('Recovery points in selected range')}
            </p>
            <p className='panel-number'>
              {catalog ? count.toLocaleString(i18n.language) : '—'}
            </p>
          </div>
          <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-3'>
            <p className='panel-label'>{t('Data backups')}</p>
            <p className='panel-number'>
              {catalog?.application_count?.toLocaleString(i18n.language) ?? '—'}
            </p>
          </div>
          <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-3'>
            <p className='panel-label'>{t('Log backups')}</p>
            <p className='panel-number'>
              {catalog?.logs_count?.toLocaleString(i18n.language) ?? '—'}
            </p>
          </div>
        </section>
        <section
          className='panel-surface min-w-0 overflow-hidden'
          aria-label={t('Backup catalog')}
        >
          <div className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3'>
            <div>
              <div className='flex flex-wrap items-center gap-2'>
                <h2
                  className='font-semibold'
                  title={`${t('Catalog updated')}: ${formatTime(catalog?.updated_at ?? null, i18n.language)}`}
                >
                  {t('Backup catalog')}
                </h2>
                {catalog?.coverage === 'partial' && (
                  <span
                    className='rounded border border-amber-200 px-2 py-0.5 text-xs text-amber-800'
                    title={t(
                      'Historical snapshots must be indexed from the backup command line.'
                    )}
                  >
                    {t('Partial index')}
                  </span>
                )}
              </div>
            </div>
            <ToggleGroup
              value={[kind]}
              onValueChange={(values) => {
                const value = values[0]
                if (
                  value === 'all' ||
                  value === 'application' ||
                  value === 'logs'
                ) {
                  setKind(value)
                  setPage(1)
                }
              }}
              variant='outline'
              aria-label={t('Backup type')}
            >
              <ToggleGroupItem value='all'>{t('All backups')}</ToggleGroupItem>
              <ToggleGroupItem value='application'>
                {t('Data backup')}
              </ToggleGroupItem>
              <ToggleGroupItem value='logs'>{t('Log backup')}</ToggleGroupItem>
            </ToggleGroup>
          </div>
          {catalog?.stale && (
            <p
              role='alert'
              className='border-b bg-amber-50 px-5 py-3 text-sm text-amber-900'
            >
              {t(
                'The catalog is outdated. The last available results are shown.'
              )}
              {catalog.error && (
                <span className='mt-1 block text-xs break-words'>
                  {catalog.error}
                </span>
              )}
            </p>
          )}
          <FiltersForm
            initial={filters}
            hosts={snapshots.data?.facets.hosts ?? []}
            nodes={snapshots.data?.facets.nodes ?? []}
            tags={snapshots.data?.facets.tags ?? []}
            onApply={(value) => {
              setFilters(value)
              setPage(1)
            }}
          />
          <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-2'>
            <div className='text-muted-foreground text-xs'>
              <span
                className='rounded border px-2 py-1'
                title={t('Times use your browser timezone: {{timezone}}.', {
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                })}
              >
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </span>
            </div>
            <div className='flex gap-2'>
              <NativeSelect
                aria-label={t('Sort by')}
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value)
                  setPage(1)
                }}
              >
                <option value='time'>{t('Capture time')}</option>
                <option value='size'>{t('Original data')}</option>
                <option value='duration'>{t('Duration')}</option>
                <option value='files'>{t('Files')}</option>
              </NativeSelect>
              <NativeSelect
                aria-label={t('Sort direction')}
                value={order}
                onChange={(event) => {
                  setOrder(event.target.value)
                  setPage(1)
                }}
              >
                <option value='desc'>{t('Descending')}</option>
                <option value='asc'>{t('Ascending')}</option>
              </NativeSelect>
            </div>
          </div>
          {snapshots.isError && (
            <div role='alert' className='border-t px-5 py-6 text-sm'>
              <p className='text-destructive'>{listError}</p>
              <Button
                className='mt-3'
                variant='outline'
                onClick={() => snapshots.refetch()}
              >
                {t('Retry')}
              </Button>
            </div>
          )}
          {snapshots.isPending && (
            <p
              role='status'
              className='text-muted-foreground px-5 py-12 text-center'
            >
              {t('Loading backups…')}
            </p>
          )}
          {snapshots.data && (
            <SnapshotTable
              data={snapshots.data}
              page={page}
              pageSize={pageSize}
              busy={snapshots.isFetching}
              onPage={setPage}
              onPageSize={(size) => {
                setPageSize(size)
                setPage(1)
              }}
              onSelect={setSelectedId}
            />
          )}
        </section>
        <footer className='text-muted-foreground flex flex-wrap justify-between gap-2 text-xs leading-5'>
          <p>
            {status.data?.repository.provider} · {status.data?.repository.host}{' '}
            · {t('Last checked')}:{' '}
            {formatTime(status.data?.checked_at ?? null, i18n.language)}
          </p>
        </footer>
      </main>
      <SnapshotDialog
        key={selectedId}
        id={selectedId}
        onClose={() => setSelectedId(null)}
      />
    </div>
  )
}
