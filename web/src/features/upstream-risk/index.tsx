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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuthStore } from '@/stores/auth-store'

import { downloadUpstreamRiskFile } from '../../../shared/upstream-risk-download'
import {
  getUpstreamRiskDownload,
  getUpstreamRiskRecords,
  upstreamRiskQuery,
} from './api'
import { UpstreamRiskFilterForm } from './filters'
import { UpstreamRiskTable } from './records-table'
import type { UpstreamRiskFilters, UpstreamRiskRecord } from './types'

const PAGE_SIZE = 20

export function UpstreamRisk() {
  const { t } = useTranslation()
  const owner = useAuthStore((state) => state.auth.user?.id)
  const [initial] = useState<UpstreamRiskFilters>(() => ({
    start_timestamp: Math.floor(Date.now() / 1000) - 24 * 60 * 60,
  }))
  const [filters, setFilters] = useState(initial)
  const [page, setPage] = useState(1)
  const [downloading, setDownloading] = useState(false)
  const downloadController = useRef<AbortController | null>(null)
  const query = useQuery({
    queryKey: ['upstream-risk', owner, filters, page],
    queryFn: ({ signal }) =>
      getUpstreamRiskRecords(filters, page, PAGE_SIZE, signal),
    gcTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
  })
  useEffect(() => () => downloadController.current?.abort(), [])

  const download = async (record?: UpstreamRiskRecord) => {
    if (downloadController.current) return
    const controller = new AbortController()
    downloadController.current = controller
    setDownloading(true)
    const filename = record
      ? `upstream-risk-${record.id}.txt`
      : `upstream-risk-${new Date().toISOString().slice(0, 10)}.zip`
    const path = record
      ? `/api/upstream-risk/${encodeURIComponent(record.id)}/download`
      : `/api/upstream-risk/export?${upstreamRiskQuery(filters)}`
    try {
      await downloadUpstreamRiskFile(
        () => getUpstreamRiskDownload(path, controller.signal),
        filename,
        controller.signal
      )
    } catch (error) {
      if (
        !controller.signal.aborted &&
        !(error instanceof DOMException && error.name === 'AbortError')
      ) {
        toast.error(
          error instanceof Error &&
            error.message ===
              'Export is too large; narrow the filters and try again'
            ? t('Export is too large; narrow the filters and try again')
            : t('Unable to download upstream risk records')
        )
      }
    } finally {
      downloadController.current = null
      if (!controller.signal.aborted) setDownloading(false)
    }
  }
  const total = query.data?.total ?? 0
  const recorder = query.error ? undefined : query.data?.recorder
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const pageStart = Math.max(1, Math.min(page - 2, totalPages - 4))
  const pageNumbers = Array.from(
    { length: Math.min(5, totalPages) },
    (_, index) => pageStart + index
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Upstream risk control')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {query.data && !query.error && (
          <Badge
            variant={query.data.recording_enabled ? 'secondary' : 'outline'}
          >
            {query.data.recording_enabled
              ? t('Recording enabled')
              : t('Recording disabled')}
          </Badge>
        )}
        <Button
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
          aria-label={t('Refresh')}
        >
          <RefreshCw />
          {t('Refresh')}
        </Button>
        <Button
          variant='outline'
          disabled={downloading || query.isFetching || !!query.error || !total}
          aria-busy={downloading}
          onClick={() => void download()}
        >
          {downloading ? <Loader2 className='animate-spin' /> : <Download />}
          {t('Download filtered requests')}
        </Button>
        {downloading && (
          <Button
            variant='ghost'
            onClick={() => {
              downloadController.current?.abort()
              setDownloading(false)
            }}
          >
            {t('Cancel')}
          </Button>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='flex flex-col gap-4'>
          {recorder && (recorder.dropped > 0 || recorder.failed > 0) && (
            <Alert>
              <AlertTriangle aria-hidden='true' />
              <AlertDescription>
                {t(
                  'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.',
                  {
                    dropped: recorder.dropped,
                    failed: recorder.failed,
                  }
                )}
              </AlertDescription>
            </Alert>
          )}
          <UpstreamRiskFilterForm
            initial={initial}
            busy={query.isFetching}
            onApply={(next) => {
              setFilters(next)
              setPage(1)
            }}
          />
          {query.error && (
            <Alert variant='destructive'>
              <AlertDescription>
                {t('Unable to load upstream risk records')}
              </AlertDescription>
            </Alert>
          )}
          {query.isPending && (
            <div
              role='status'
              aria-label={t('Loading...')}
              className='flex flex-col gap-2'
            >
              <Skeleton className='h-12 w-full' />
              <Skeleton className='h-48 w-full' />
            </div>
          )}
          {!query.isPending && !query.error && !query.data?.items.length && (
            <Empty className='border'>
              <EmptyHeader>
                <EmptyMedia variant='icon'>
                  <ShieldAlert />
                </EmptyMedia>
                <EmptyTitle>{t('No upstream risk records')}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          )}
          {!query.error && !!query.data?.items.length && (
            <UpstreamRiskTable
              records={query.data.items}
              downloading={downloading || query.isFetching}
              onDownload={(record) => void download(record)}
            />
          )}
          {!query.error && query.data && (
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <span className='text-muted-foreground text-sm'>
                {t('Total')}: {total}
              </span>
              <nav
                aria-label={t('Pagination')}
                className='flex items-center gap-1'
              >
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page <= 1 || query.isFetching}
                  onClick={() => setPage(page - 1)}
                >
                  {t('Previous')}
                </Button>
                {pageStart > 1 && <span aria-hidden>…</span>}
                {pageNumbers.map((number) => (
                  <Button
                    key={number}
                    size='sm'
                    variant={page === number ? 'default' : 'ghost'}
                    disabled={query.isFetching}
                    aria-current={page === number ? 'page' : undefined}
                    onClick={() => setPage(number)}
                  >
                    {number}
                  </Button>
                ))}
                {pageStart + pageNumbers.length - 1 < totalPages && (
                  <span aria-hidden>…</span>
                )}
                <Button
                  variant='outline'
                  size='sm'
                  disabled={page >= totalPages || query.isFetching}
                  onClick={() => setPage(page + 1)}
                >
                  {t('Next')}
                </Button>
              </nav>
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
