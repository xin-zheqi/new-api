import { useTranslation } from 'react-i18next'

import { formatTime } from './api'
import { NodeBadge } from './NodeBadge'
import type { PanelStatus } from './types'

export function StatusOverview(props: { status: PanelStatus }) {
  const { t, i18n } = useTranslation()
  const backup = props.status.backup
  const phases: Record<string, string> = {
    repository: t('Checking repository'),
    waiting: t('Waiting for next backup'),
    repository_ready: t('Repository ready'),
    initializing: t('Preparing repository'),
    archiving_logs: t('Archiving logs'),
    logs_archived: t('Logs archived'),
    exporting: t('Exporting databases'),
    exported: t('Databases exported'),
    uploading: t('Uploading data backup'),
    verifying: t('Verifying snapshot'),
    success: t('Backup completed'),
    failed: t('Backup failed'),
    error: t('Backup failed'),
    running: t('Backup in progress'),
    stopped: t('Backup stopped'),
    retrying: t('Retrying backup'),
    unknown: t('Unknown'),
  }
  const phase = phases[backup.phase] ?? phases[backup.state] ?? t('Unknown')
  const serviceStates = {
    up: t('Reachable'),
    down: t('Unreachable'),
    unknown: t('Unknown'),
  }
  return (
    <section
      aria-label={t('Current service status')}
      className='grid gap-4 md:grid-cols-[1.35fr_1fr]'
    >
      <div className='panel-surface p-4'>
        <div className='flex items-center justify-between gap-3'>
          <h2 className='text-sm font-semibold'>
            {t('Current service status')}
          </h2>
          <span
            className='panel-label'
            title={t(
              'HTTP and TCP checks show connectivity, not container uptime or restart history.'
            )}
          >
            {t('Connection checks')}
          </span>
        </div>
        <div className='mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4'>
          {props.status.services.map((service) => (
            <div key={service.name} className='min-w-0'>
              <div className='flex items-center gap-2'>
                <span
                  className={`size-2 shrink-0 rounded-full ${service.status === 'up' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  aria-hidden='true'
                />
                <span
                  className='truncate text-xs font-semibold'
                  title={service.name}
                >
                  {service.name}
                </span>
              </div>
              <p className='mt-2 text-sm'>{serviceStates[service.status]}</p>
              <p className='text-muted-foreground mt-1 text-xs'>
                {service.check.toUpperCase()} ·{' '}
                {service.latency_ms === null
                  ? '—'
                  : `${Math.round(service.latency_ms)} ms`}
              </p>
            </div>
          ))}
        </div>
      </div>
      <div className='panel-surface p-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold'>{t('Backup scheduler')}</h2>
          <span
            className={`text-xs ${backup.heartbeat_fresh ? 'text-emerald-700' : 'text-amber-800'}`}
          >
            {backup.heartbeat_fresh
              ? t('Heartbeat active')
              : t('Heartbeat unavailable')}
          </span>
        </div>
        <p className='mt-3 text-base font-semibold'>{phase}</p>
        {backup.state === 'failed' && backup.phase === 'waiting' && (
          <p className='text-destructive mt-2 text-sm'>{t('Backup failed')}</p>
        )}
        <dl className='mt-3 grid gap-1.5 text-xs'>
          <div className='flex flex-wrap items-center justify-between gap-x-4 gap-y-1'>
            <dt className='text-muted-foreground'>{t('Current node')}</dt>
            <dd>
              <NodeBadge nodeId={props.status.repository.node_id} />
            </dd>
          </div>
          <div className='flex flex-wrap justify-between gap-x-4 gap-y-1'>
            <dt className='text-muted-foreground'>
              {t('Last successful backup')}
            </dt>
            <dd className='tabular-nums'>
              {formatTime(backup.last_success, i18n.language)}
            </dd>
          </div>
          <div className='flex flex-wrap justify-between gap-x-4 gap-y-1'>
            <dt className='text-muted-foreground'>
              {t('Next scheduled backup')}
            </dt>
            <dd className='tabular-nums'>
              {formatTime(backup.next_run_at, i18n.language)}
            </dd>
          </div>
        </dl>
        {!backup.healthy && (
          <p className='mt-3 text-xs text-amber-800'>
            {t('A recent successful backup has not been confirmed.')}
          </p>
        )}
        {backup.error && (
          <p role='alert' className='text-destructive mt-3 text-xs break-words'>
            {backup.error}
          </p>
        )}
      </div>
    </section>
  )
}
