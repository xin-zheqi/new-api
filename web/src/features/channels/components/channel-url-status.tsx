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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Check, Loader2, Network, RefreshCw } from 'lucide-react'
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  type ChannelURLStatus,
  getChannelURLStatus,
  refreshChannelURLs,
} from '../api'
import {
  CHANNEL_URL_STRATEGIES,
  hasMultipleChannelURLs,
} from '../lib/channel-urls'
import type { Channel } from '../types'

const URL_STATUS = {
  unknown: { label: 'Not measured', dot: 'bg-muted-foreground' },
  reachable: { label: 'Reachable', dot: 'bg-success' },
  blocked: { label: 'HTTP restricted', dot: 'bg-warning' },
  server_error: { label: 'Upstream error', dot: 'bg-destructive' },
  unreachable: { label: 'Unreachable', dot: 'bg-destructive' },
  redirect: { label: 'Redirect', dot: 'bg-warning' },
} as const

const URL_ERROR_KEYS: Record<string, string> = {
  connection_failed: 'Connection failed',
  dns_failed: 'DNS lookup failed',
  timeout: 'Probe timed out',
}

type InspectedChannel = Pick<Channel, 'id' | 'name'>
const OpenRouteStatus = createContext<
  ((channel: InspectedChannel) => void) | null
>(null)

// Keep the dialog outside responsive table rows. The edit sheet uses its own
// instance so Base UI can restore focus and keep the draft when it closes.
export function ChannelURLStatusProvider({
  children,
}: {
  children: ReactNode
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const [channel, setChannel] = useState<InspectedChannel | null>(null)
  const canRead = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )
  return (
    <OpenRouteStatus.Provider value={canRead ? setChannel : null}>
      {children}
      <Dialog
        open={canRead && !!channel}
        onOpenChange={(open) => {
          if (!open) setChannel(null)
        }}
        title={
          channel ? `${t('URL routes')} · ${channel.name}` : t('URL routes')
        }
        titleClassName='pr-6 text-lg leading-snug break-words'
      >
        {canRead && channel && (
          <ChannelURLStatusPanel
            key={channel.id}
            channelId={channel.id}
            canRefresh={hasPermission(
              user,
              ADMIN_PERMISSION_RESOURCES.CHANNEL,
              ADMIN_PERMISSION_ACTIONS.OPERATE
            )}
          />
        )}
      </Dialog>
    </OpenRouteStatus.Provider>
  )
}

export function ChannelURLStatusButton({
  channel,
}: {
  channel: Pick<Channel, 'id' | 'setting' | 'name'>
}) {
  const { t } = useTranslation()
  const open = useContext(OpenRouteStatus)
  if (!open || !hasMultipleChannelURLs(channel.setting)) return null
  return (
    <Button
      type='button'
      variant='outline'
      className='min-h-9 text-[15px]'
      onClick={(event) => {
        event.stopPropagation()
        open({ id: channel.id, name: channel.name })
      }}
    >
      <Network className='size-4' />
      {t('URL routes')}
    </Button>
  )
}

export function ChannelURLStatusPanel(props: {
  channelId: number
  canRefresh: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  // Keep only the node choices when switching. Failed remote reads must still
  // allow switching back without showing measurements from another node.
  const [selection, setSelection] = useState<{
    id: string
    nodes: ChannelURLStatus['nodes']
  }>({ id: '', nodes: [] })
  const node = selection.id
  const pollStarted = useRef(0)
  const queryKey = ['channels', 'url-status', props.channelId, node]
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      getChannelURLStatus(props.channelId, node || undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (state) => {
      if (!state.state.data?.pending) {
        pollStarted.current = 0
        return false
      }
      if (!pollStarted.current) pollStarted.current = Date.now()
      return Date.now() - pollStarted.current < 30_000 ? 1000 : false
    },
  })
  const refresh = useMutation({
    mutationFn: (target: { node: string; url?: string }) =>
      refreshChannelURLs(props.channelId, target.node || undefined, target.url),
    onSuccess: (data, target) => {
      pollStarted.current = Date.now()
      // Keep an in-flight response associated with the node it measured.
      client.setQueryData(
        ['channels', 'url-status', props.channelId, target.node],
        data
      )
    },
  })
  const status = query.data
  const nodes = status?.nodes ?? selection.nodes
  const measuring = refresh.isPending || !!status?.pending
  const error = query.error || refresh.error
  return (
    <section
      className='flex min-w-0 flex-col gap-4 text-[15px] leading-normal'
      aria-label={t('URL routes')}
    >
      {nodes.length > 0 && (
        <div className='grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(9rem,1fr)]'>
          <div className='flex min-w-0 flex-col gap-1.5'>
            <span className='font-medium'>{t('Service node')}</span>
            <Select
              items={nodes.map((item) => ({
                value: item.id,
                label: `${item.name}${item.current ? ` · ${t('Current node')}` : ''}${!item.online ? ` · ${t('Offline')}` : ''}`,
              }))}
              value={
                node ||
                nodes.find((item) => item.current)?.id ||
                status?.node ||
                ''
              }
              onValueChange={(value) => {
                pollStarted.current = 0
                refresh.reset()
                setSelection({ id: value || '', nodes })
              }}
            >
              <SelectTrigger
                aria-label={t('Service node')}
                className='w-full min-w-0 text-[15px] data-[size=default]:h-10'
              >
                <SelectValue className='min-w-0 truncate' />
              </SelectTrigger>
              <SelectContent>
                {nodes.map((item) => (
                  <SelectItem
                    className='min-h-9 text-[15px]'
                    key={item.id}
                    value={item.id}
                    disabled={!item.online}
                  >
                    {item.name}
                    {item.current ? ` · ${t('Current node')}` : ''}
                    {!item.online ? ` · ${t('Offline')}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {status && (
            <p className='flex flex-wrap items-baseline gap-x-2 sm:flex-col sm:gap-y-1.5'>
              <span className='text-muted-foreground'>
                {t('URL selection strategy')}
              </span>
              <strong className='font-semibold sm:flex sm:min-h-10 sm:items-center'>
                {t(CHANNEL_URL_STRATEGIES[status.strategy])}
              </strong>
            </p>
          )}
        </div>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          type='button'
          variant='outline'
          className='min-h-10 text-[15px]'
          disabled={query.isFetching}
          onClick={() => {
            pollStarted.current = 0
            void query.refetch()
          }}
        >
          <RefreshCw className='size-4' />
          {t('Refresh status')}
        </Button>
        <Button
          type='button'
          variant='secondary'
          className='bg-foreground text-background hover:bg-foreground/90 min-h-10 text-[15px]'
          disabled={!props.canRefresh || measuring || !status}
          onClick={() => refresh.mutate({ node })}
        >
          {measuring ? (
            <Loader2 className='size-4 animate-spin' />
          ) : (
            <Activity className='size-4' />
          )}
          {measuring ? t('Measuring…') : t('Measure all URLs')}
        </Button>
      </div>
      {error && (
        <p role='alert' className='text-destructive break-words'>
          {error.message}
        </p>
      )}
      {query.isPending && <p role='status'>{t('Loading...')}</p>}
      {status && (
        <ul className='m-0 grid list-none gap-2.5 p-0'>
          {status.urls.map((item, index) => {
            const observation = URL_STATUS[item.status] ?? URL_STATUS.unknown
            const stale =
              !!item.checked_at && Date.now() / 1000 - item.checked_at > 180
            const preferred =
              status.strategy === 'latency' && status.preferred_url === item.url
            const recent =
              status.strategy !== 'latency' && status.last_used_url === item.url
            // The probe also times failed connections. Only an HTTP result has latency.
            const latency =
              item.checked_at &&
              !item.error &&
              item.status !== 'unreachable' &&
              item.status !== 'unknown'
                ? item.latency_ms
                : undefined
            return (
              <li
                key={item.url}
                className={cn(
                  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 rounded-lg border p-3 sm:px-4',
                  preferred && 'border-success bg-success/5'
                )}
              >
                <span className='min-w-0 self-center text-base font-medium [overflow-wrap:anywhere]'>
                  {item.url}
                </span>
                <strong className='text-right text-lg leading-6 font-semibold whitespace-nowrap tabular-nums'>
                  {latency == null ? '—' : `${Math.round(latency)} ms`}
                </strong>
                <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 self-center'>
                  <span className='inline-flex items-center gap-2'>
                    <span
                      aria-hidden='true'
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        observation.dot
                      )}
                    />
                    {item.error
                      ? t(URL_ERROR_KEYS[item.error] || 'Probe failed')
                      : t(observation.label)}
                    {item.http_status ? ` · HTTP ${item.http_status}` : ''}
                  </span>
                  {preferred && (
                    <span className='inline-flex items-center gap-1 font-semibold'>
                      <Check
                        aria-hidden='true'
                        className='text-success size-4'
                      />
                      {t('Preferred on this node')}
                    </span>
                  )}
                  {recent && (
                    <span className='text-foreground font-medium'>
                      {t('Last selected on this node')}
                    </span>
                  )}
                  {stale && (
                    <span className='text-muted-foreground'>
                      {t('Measurement expired')}
                    </span>
                  )}
                  {item.checked_at ? (
                    <time
                      className='text-muted-foreground tabular-nums'
                      title={new Date(item.checked_at * 1000).toLocaleString()}
                    >
                      {new Date(item.checked_at * 1000).toLocaleTimeString()}
                    </time>
                  ) : null}
                </div>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-9 justify-self-end text-[15px]'
                  aria-label={t('Measure URL {{number}}', {
                    number: index + 1,
                  })}
                  disabled={!props.canRefresh || measuring}
                  onClick={() => refresh.mutate({ node, url: item.url })}
                >
                  {t('Measure latency')}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {status?.updated_at ? (
        <p className='text-muted-foreground tabular-nums'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </p>
      ) : null}
    </section>
  )
}
