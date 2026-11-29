import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { formatBytes, formatDuration, formatTime } from './api'
import { NodeBadge } from './NodeBadge'
import type { SnapshotPage } from './types'

export function SnapshotTable(props: {
  data: SnapshotPage
  page: number
  pageSize: number
  busy: boolean
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  onSelect: (id: string) => void
}) {
  const { t, i18n } = useTranslation()
  return (
    <>
      <div aria-busy={props.busy}>
        <Table>
          <TableHeader className='bg-muted/40'>
            <TableRow>
              <TableHead className='pl-5'>{t('Capture time')}</TableHead>
              <TableHead>{t('Source node')}</TableHead>
              <TableHead>{t('Backup type')}</TableHead>
              <TableHead>{t('Snapshot ID')}</TableHead>
              <TableHead>{t('Original data')}</TableHead>
              <TableHead>{t('New stored data')}</TableHead>
              <TableHead>{t('Duration')}</TableHead>
              <TableHead>{t('Files')}</TableHead>
              <TableHead className='pr-5 text-right'>{t('Details')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.data.items.map((snapshot) => (
              <TableRow key={snapshot.id}>
                <TableCell className='pl-5'>
                  <span className='font-medium'>
                    {formatTime(snapshot.time, i18n.language)}
                  </span>
                  <p className='text-muted-foreground mt-1 text-xs!'>
                    {snapshot.hostname}
                  </p>
                </TableCell>
                <TableCell className='min-w-36'>
                  <NodeBadge nodeId={snapshot.node_id} />
                </TableCell>
                <TableCell>
                  <span className='bg-muted rounded-md px-2 py-1 text-xs! font-medium'>
                    {snapshot.kind === 'logs'
                      ? t('Log backup')
                      : t('Data backup')}
                  </span>
                </TableCell>
                <TableCell>
                  <code
                    title={snapshot.id}
                    className='bg-muted rounded px-1.5 py-1 font-mono text-xs!'
                  >
                    {snapshot.short_id}
                  </code>
                </TableCell>
                <TableCell>{formatBytes(snapshot.total_bytes)}</TableCell>
                <TableCell>{formatBytes(snapshot.added_bytes)}</TableCell>
                <TableCell>
                  {formatDuration(snapshot.duration_seconds)}
                </TableCell>
                <TableCell>
                  {snapshot.files?.toLocaleString(i18n.language) ?? '—'}
                </TableCell>
                <TableCell className='pr-5 text-right'>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => props.onSelect(snapshot.id)}
                    aria-label={t('View snapshot {{id}}', {
                      id: snapshot.short_id,
                    })}
                  >
                    {t('View details')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {props.data.items.length === 0 && (
          <div role='status' className='px-6 py-16 text-center'>
            <p className='font-medium'>{t('No backups match these filters')}</p>
            <p className='text-muted-foreground mt-2 text-sm'>
              {t('Try a different time range or reset the filters.')}
            </p>
          </div>
        )}
      </div>
      <div className='flex flex-wrap items-center justify-between gap-4 border-t px-5 py-4'>
        <p className='text-muted-foreground text-sm' aria-live='polite'>
          {t('{{count}} matching backups', { count: props.data.total })}
        </p>
        <div className='flex flex-wrap items-center gap-3'>
          <NativeSelect
            aria-label={t('Rows per page')}
            value={props.pageSize}
            onChange={(event) => props.onPageSize(Number(event.target.value))}
          >
            {[20, 50, 100].map((size) => (
              <option key={size} value={size}>
                {t('{{count}} per page', { count: size })}
              </option>
            ))}
          </NativeSelect>
          <Button
            variant='outline'
            disabled={props.page <= 1 || props.busy}
            onClick={() => props.onPage(props.page - 1)}
          >
            {t('Previous page')}
          </Button>
          <span className='text-sm tabular-nums'>
            {t('Page {{page}} of {{pages}}', {
              page: props.page,
              pages: Math.max(1, props.data.pages),
            })}
          </span>
          <Button
            variant='outline'
            disabled={props.page >= props.data.pages || props.busy}
            onClick={() => props.onPage(props.page + 1)}
          >
            {t('Next page')}
          </Button>
        </div>
      </div>
    </>
  )
}
