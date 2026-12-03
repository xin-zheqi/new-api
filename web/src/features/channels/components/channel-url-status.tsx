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
import { Activity, Loader2, Network, RefreshCw } from 'lucide-react'
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import '../../../../shared/channel-route-controls.css'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { ChannelRouteTable } from '../../../../shared/channel-route-table'
import {
  type ChannelURLStatus,
  getChannelURLStatus,
  refreshChannelURLs,
  setChannelURLStrategy,
} from '../api'
import { channelsQueryKeys } from '../lib/channel-actions'
import {
  CHANNEL_URL_STRATEGIES,
  hasMultipleChannelURLs,
  type ChannelURLStrategy,
} from '../lib/channel-urls'
import type { Channel } from '../types'

type InspectedChannel = Pick<Channel, 'id' | 'name'>
const OpenRouteStatus = createContext<
  ((channel: InspectedChannel) => void) | null
>(null)

// Keep the dialog outside responsive table rows. The edit sheet uses its own
// instance so Base UI can restore focus and keep the draft when it closes.
export function ChannelURLStatusProvider({
  children,
  onStrategySaved,
}: {
  children: ReactNode
  onStrategySaved?: (value: ChannelURLStrategy) => void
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
          <span className='route-dialog-title'>
            <span>{t('URL routes')}</span>
            {channel?.name && (
              <span className='route-channel-name'>{channel.name}</span>
            )}
          </span>
        }
        contentClassName='max-h-[calc(100dvh-2rem)] sm:max-w-[min(55rem,calc(100%-2rem))] [&>.overflow-y-auto]:max-h-none'
        titleClassName='pr-6 text-lg leading-snug break-words'
      >
        {canRead && channel && (
          <ChannelURLStatusPanel
            key={channel.id}
            channelId={channel.id}
            canEdit={hasPermission(
              user,
              ADMIN_PERMISSION_RESOURCES.CHANNEL,
              ADMIN_PERMISSION_ACTIONS.WRITE
            )}
            onStrategySaved={onStrategySaved}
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
  placeholder = false,
}: {
  channel: Pick<Channel, 'id' | 'setting' | 'name'>
  placeholder?: boolean
}) {
  const { t } = useTranslation()
  const open = useContext(OpenRouteStatus)
  if (!open || !hasMultipleChannelURLs(channel.setting)) {
    return placeholder ? <span aria-hidden='true'>—</span> : null
  }
  return (
    <button
      type='button'
      className='route-action'
      onClick={(event) => {
        event.stopPropagation()
        open({ id: channel.id, name: channel.name })
      }}
    >
      <Network className='size-4' />
      {t('URL routes')}
    </button>
  )
}

export function ChannelURLStatusPanel(props: {
  channelId: number
  canRefresh: boolean
  canEdit?: boolean
  onStrategySaved?: (value: ChannelURLStrategy) => void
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
      if (state.state.status === 'error' || !state.state.data?.pending) {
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
  const save = useMutation({
    mutationFn: (value: ChannelURLStrategy) =>
      setChannelURLStrategy(props.channelId, value),
    onSuccess: async (confirmed) => {
      props.onStrategySaved?.(confirmed)
      const key = ['channels', 'url-status', props.channelId]
      await client.cancelQueries({ queryKey: key })
      // Only update the shared policy; never substitute another node's observations.
      client.setQueriesData<ChannelURLStatus>(
        { queryKey: key },
        (old) =>
          old && {
            ...old,
            strategy: confirmed,
            preferred_url:
              old.strategy === confirmed ? old.preferred_url : undefined,
          }
      )
      void client.invalidateQueries({ queryKey: channelsQueryKeys.lists() })
      // Refetching an open edit sheet resets the form. Its callback updates just
      // the strategy; mark the detail stale for the next time the editor opens.
      void client.invalidateQueries({
        queryKey: channelsQueryKeys.detail(props.channelId),
        refetchType: 'none',
      })
      await client.invalidateQueries({ queryKey: key })
    },
  })
  // A refetch error can coexist with cached data. Keep the selector but never
  // offer old readings or node operations as current after such a failure.
  const status = query.isError ? undefined : query.data
  const nodes = query.data?.nodes ?? selection.nodes
  const measuring = refresh.isPending || !!status?.pending
  const error = query.error || save.error || refresh.error
  return (
    <section className='route-controls' aria-label={t('URL routes')}>
      <div className='route-configbar'>
        {status && (
          <div className='route-policy'>
            <span className='route-label'>{t('URL selection strategy')}</span>
            {props.canEdit && !status.strategy_locked ? (
              <div
                role='group'
                aria-label={t('URL selection strategy')}
                className='route-switch'
                aria-busy={save.isPending}
              >
                {(
                  Object.keys(CHANNEL_URL_STRATEGIES) as ChannelURLStrategy[]
                ).map((value) => (
                  <button
                    key={value}
                    type='button'
                    className='route-action'
                    aria-pressed={status.strategy === value}
                    disabled={save.isPending || refresh.isPending}
                    onClick={() => {
                      if (value !== status.strategy) save.mutate(value)
                    }}
                  >
                    {t(CHANNEL_URL_STRATEGIES[value])}
                  </button>
                ))}
              </div>
            ) : (
              <strong>{t(CHANNEL_URL_STRATEGIES[status.strategy])}</strong>
            )}
          </div>
        )}
        {nodes.length > 0 && (
          <div className='route-node-field'>
            <span className='route-label'>{t('Service node')}</span>
            {nodes.length === 1 ? (
              <span className='route-node-name'>{nodes[0].name}</span>
            ) : (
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
                disabled={save.isPending}
                onValueChange={(value) => {
                  pollStarted.current = 0
                  refresh.reset()
                  setSelection({ id: value || '', nodes })
                }}
              >
                <SelectTrigger
                  aria-label={t('Service node')}
                  className='route-select w-full min-w-0 text-[15px] data-[size=default]:h-10'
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
            )}
          </div>
        )}
        <div className='route-tools'>
          <button
            type='button'
            className='route-action'
            disabled={query.isFetching || save.isPending}
            onClick={() => {
              pollStarted.current = 0
              refresh.reset()
              save.reset()
              void query.refetch()
            }}
          >
            <RefreshCw className='size-4' />
            {t('Refresh status')}
          </button>
          <button
            type='button'
            className='route-action route-primary'
            disabled={
              !props.canRefresh || measuring || !status || save.isPending
            }
            onClick={() => refresh.mutate({ node })}
          >
            {measuring ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <Activity className='size-4' />
            )}
            {measuring ? t('Measuring…') : t('Measure all URLs')}
          </button>
        </div>
      </div>
      {error && (
        <p role='alert' className='route-error'>
          {error.message}
        </p>
      )}
      {query.isPending && <p role='status'>{t('Loading...')}</p>}
      {status && (
        <ChannelRouteTable
          status={status}
          t={t}
          disabled={!props.canRefresh || measuring || save.isPending}
          measure={(url) => refresh.mutate({ node, url })}
        />
      )}
      {status?.updated_at ? (
        <p className='route-updated'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </p>
      ) : null}
    </section>
  )
}
