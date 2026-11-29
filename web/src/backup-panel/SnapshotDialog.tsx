import { useQuery } from '@tanstack/react-query'
import axios from 'axios'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { formatBytes, formatDuration, formatTime, panelApi } from './api'
import { NodeBadge } from './NodeBadge'
import type { SnapshotDetail } from './types'

export function SnapshotDialog(props: {
  id: string | null
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle'
  )
  const detail = useQuery({
    queryKey: ['panel', 'snapshot', props.id],
    queryFn: async ({ signal }) =>
      (
        await panelApi.get<SnapshotDetail>(`/snapshots/${props.id}`, {
          signal,
          timeout: 125_000,
        })
      ).data,
    enabled: Boolean(props.id),
  })
  const snapshot = detail.data
  let restoreReason = t(
    'Read-only access. Restore backups manually from the server terminal.'
  )
  switch (snapshot?.restore_reason) {
    case 'This log snapshot has no source node tag and cannot be restored safely':
      restoreReason = t(
        'This log snapshot has no source node tag and cannot be restored safely'
      )
      break
    case 'Application restore requires a database or recovery node':
      restoreReason = t(
        'Application restore requires a database or recovery node'
      )
      break
    case 'This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI':
      restoreReason = t(
        'This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI'
      )
      break
  }
  return (
    <Dialog
      open={Boolean(props.id)}
      onOpenChange={(open) => {
        if (!open) {
          setCopyState('idle')
          props.onClose()
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className='max-h-[90svh] overflow-y-auto p-6 sm:max-w-2xl'
      >
        <DialogHeader>
          <DialogTitle>{t('Snapshot details')}</DialogTitle>
          <DialogDescription>
            {t('Inspect this backup and copy its manual restore command.')}
          </DialogDescription>
        </DialogHeader>
        {detail.isPending && (
          <p role='status'>{t('Loading backup details…')}</p>
        )}
        {detail.isError && (
          <div role='alert'>
            <p className='text-destructive'>
              {axios.isAxiosError(detail.error) &&
              detail.error.response?.status === 404
                ? t('This snapshot no longer exists in the repository.')
                : t(
                    'Could not verify this backup. Check repository access or try again shortly.'
                  )}
            </p>
            <Button
              className='mt-3'
              variant='outline'
              onClick={() => detail.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        )}
        {snapshot && !detail.isError && (
          <>
            <div className='bg-muted/30 rounded-lg border p-4'>
              <span className='panel-label'>{t('Snapshot ID')}</span>
              <code className='mt-2 block text-sm break-all'>
                {snapshot.id}
              </code>
            </div>
            <dl className='grid grid-cols-2 gap-x-6 gap-y-4 text-sm'>
              <div>
                <dt className='panel-label'>{t('Backup type')}</dt>
                <dd className='mt-1'>
                  {snapshot.kind === 'logs'
                    ? t('Log backup')
                    : t('Data backup')}
                </dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Host')}</dt>
                <dd className='mt-1 break-all'>{snapshot.hostname}</dd>
              </div>
              <div className='min-w-0'>
                <dt className='panel-label'>{t('Source node')}</dt>
                <dd className='mt-1'>
                  <NodeBadge nodeId={snapshot.node_id} />
                </dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Capture time')}</dt>
                <dd className='mt-1'>
                  {formatTime(snapshot.time, i18n.language)}
                </dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Completed at')}</dt>
                <dd className='mt-1'>
                  {formatTime(snapshot.backup_end, i18n.language)}
                </dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Original data')}</dt>
                <dd className='mt-1'>{formatBytes(snapshot.total_bytes)}</dd>
              </div>
              <div>
                <dt className='panel-label'>{t('New stored data')}</dt>
                <dd className='mt-1'>{formatBytes(snapshot.added_bytes)}</dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Duration')}</dt>
                <dd className='mt-1'>
                  {formatDuration(snapshot.duration_seconds)}
                </dd>
              </div>
              <div>
                <dt className='panel-label'>{t('Files')}</dt>
                <dd className='mt-1'>
                  {snapshot.files?.toLocaleString(i18n.language) ?? '—'}
                </dd>
              </div>
            </dl>
            <div>
              <h3 className='panel-label'>{t('Included paths')}</h3>
              <ul className='mt-2 grid gap-1 text-sm'>
                {snapshot.paths.map((path) => (
                  <li key={path} className='font-mono break-all'>
                    {path}
                  </li>
                ))}
              </ul>
            </div>
            {snapshot.excludes.length > 0 && (
              <div>
                <h3 className='panel-label'>{t('Excluded paths')}</h3>
                <ul className='mt-2 grid gap-1 text-sm'>
                  {snapshot.excludes.map((path) => (
                    <li key={path} className='font-mono break-all'>
                      {path}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <details className='rounded-lg border p-3'>
              <summary className='panel-label w-fit cursor-pointer'>
                {t('Tags')}
              </summary>
              <ul className='mt-3 flex flex-wrap gap-2'>
                {snapshot.tags.map((tag) => (
                  <li key={tag} className='max-w-full'>
                    <code className='bg-muted inline-block rounded border px-2 py-1 text-xs break-all'>
                      {tag}
                    </code>
                  </li>
                ))}
              </ul>
            </details>
            <p className='text-muted-foreground text-xs leading-5'>
              {t(
                'New stored data is the compressed, deduplicated addition for this snapshot, not the total repository size.'
              )}
            </p>
            <section className='border-primary/20 bg-primary/4 rounded-lg border p-4'>
              <h3 className='font-medium'>{t('Manual restore command')}</h3>
              {snapshot.restore_available ? (
                <>
                  <p className='text-muted-foreground mt-2 text-xs leading-5'>
                    {t(
                      'Run this in the deployment directory on your server. Files are extracted into ./restore; this does not import the database or replace live files.'
                    )}
                  </p>
                  <textarea
                    aria-label={t('Manual restore command')}
                    className='bg-background mt-3 min-h-28 w-full resize-y rounded-md border p-3 font-mono text-xs leading-5'
                    readOnly
                    value={snapshot.restore_command}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    variant='outline'
                    className='mt-2'
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          snapshot.restore_command
                        )
                        setCopyState('copied')
                      } catch {
                        setCopyState('failed')
                      }
                    }}
                  >
                    {copyState === 'copied' ? t('Copied') : t('Copy command')}
                  </Button>
                  {copyState === 'failed' && (
                    <p role='status' className='mt-2 text-xs'>
                      {t(
                        'Clipboard unavailable. Select and copy the command above.'
                      )}
                    </p>
                  )}
                </>
              ) : (
                <p
                  role='status'
                  className='text-muted-foreground mt-2 text-sm leading-6'
                >
                  {restoreReason}
                </p>
              )}
            </section>
          </>
        )}
        <DialogClose
          render={<Button variant='outline' className='justify-self-end' />}
        >
          {t('Close')}
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
