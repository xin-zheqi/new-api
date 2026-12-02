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
import { Loader2, Network, RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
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

import { getChannelURLStatus, refreshChannelURLs } from '../api'
import { hasMultipleChannelURLs } from '../lib/channel-urls'
import type { Channel } from '../types'

const URL_STATUS_KEYS = {
  unknown: 'Not measured',
  reachable: 'Reachable',
  blocked: 'HTTP restricted',
  server_error: 'Upstream error',
  unreachable: 'Unreachable',
  redirect: 'Redirect',
} as const

const URL_ERROR_KEYS: Record<string, string> = {
  connection_failed: 'Connection failed',
  dns_failed: 'DNS lookup failed',
  timeout: 'Probe timed out',
}

export function ChannelURLStatusButton(props: {
  channel: Pick<Channel, 'id' | 'setting' | 'name'>
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const [open, setOpen] = useState(false)
  const canRead = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )
  if (!canRead || !hasMultipleChannelURLs(props.channel.setting)) return null

  return (
    <>
      <Button
        type='button'
        variant='outline'
        size='sm'
        onClick={(event) => {
          event.stopPropagation()
          setOpen(true)
        }}
      >
        <Network className='size-3.5' />
        {t('URL routes')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`${t('URL routes')} · ${props.channel.name}`}
      >
        {open && (
          <ChannelURLStatusPanel
            channelId={props.channel.id}
            canRefresh={hasPermission(
              user,
              ADMIN_PERMISSION_RESOURCES.CHANNEL,
              ADMIN_PERMISSION_ACTIONS.OPERATE
            )}
          />
        )}
      </Dialog>
    </>
  )
}

export function ChannelURLStatusPanel(props: {
  channelId: number
  canRefresh: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [node, setNode] = useState('')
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
  const error = query.error || refresh.error
  return (
    <section className='space-y-4' aria-label={t('URL routes')}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {status && (
          <Select
            items={status.nodes.map((item) => ({
              value: item.id,
              label: `${item.name}${item.current ? ` · ${t('Current node')}` : ''}${!item.online ? ` · ${t('Offline')}` : ''}`,
            }))}
            value={
              node ||
              status.nodes.find((item) => item.current)?.id ||
              status.node
            }
            onValueChange={(value) => {
              pollStarted.current = 0
              setNode(value || '')
            }}
          >
            <SelectTrigger
              aria-label={t('Service node')}
              className='max-w-full min-w-36'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {status.nodes.map((item) => (
                <SelectItem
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
        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            disabled={query.isFetching}
            aria-label={t('Refresh status')}
            onClick={() => {
              pollStarted.current = 0
              void query.refetch()
            }}
          >
            <RefreshCw className='size-4' />
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={
              !props.canRefresh ||
              refresh.isPending ||
              !!status?.pending ||
              query.isPending
            }
            onClick={() => refresh.mutate({ node })}
          >
            {refresh.isPending || status?.pending ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <RefreshCw className='size-4' />
            )}
            {t('Measure latency')}
          </Button>
        </div>
      </div>
      {error && (
        <p role='alert' className='text-destructive text-sm'>
          {error.message}
        </p>
      )}
      {query.isPending && <p role='status'>{t('Loading...')}</p>}
      {status?.urls.map((item, index) => {
        const stale =
          !!item.checked_at && Date.now() / 1000 - item.checked_at > 180
        const preferred =
          status.strategy === 'latency' && status.preferred_url === item.url
        const recent =
          status.strategy !== 'latency' && status.last_used_url === item.url
        return (
          <div
            key={item.url}
            className={cn(
              'space-y-2 rounded-lg border p-3',
              preferred && 'border-success bg-success/5'
            )}
          >
            <div className='flex flex-wrap items-start justify-between gap-2'>
              <span className='min-w-0 font-mono text-sm break-all'>
                {item.url}
              </span>
              <div className='flex shrink-0 items-center gap-2'>
                <strong className='font-mono text-base tabular-nums'>
                  {!item.checked_at || item.latency_ms === undefined
                    ? '—'
                    : `${Math.round(item.latency_ms)} ms`}
                </strong>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  aria-label={t('Measure URL {{number}}', {
                    number: index + 1,
                  })}
                  disabled={
                    !props.canRefresh || refresh.isPending || status.pending
                  }
                  onClick={() => refresh.mutate({ node, url: item.url })}
                >
                  <RefreshCw className='size-3.5' />
                </Button>
              </div>
            </div>
            <div className='text-muted-foreground flex flex-wrap items-center gap-3 text-sm'>
              <span>
                {stale
                  ? t('Measurement expired')
                  : t(URL_STATUS_KEYS[item.status])}
                {item.http_status ? ` · HTTP ${item.http_status}` : ''}
              </span>
              {preferred && (
                <span className='text-success font-medium'>
                  {t('Preferred on this node')}
                </span>
              )}
              {recent && (
                <span className='text-foreground font-medium'>
                  {t('Last selected on this node')}
                </span>
              )}
              {item.checked_at ? (
                <time>
                  {new Date(item.checked_at * 1000).toLocaleTimeString()}
                </time>
              ) : null}
            </div>
            {item.error && (
              <p className='text-destructive text-sm break-words'>
                {t(URL_ERROR_KEYS[item.error] || 'Probe failed')}
              </p>
            )}
          </div>
        )
      })}
      {status?.updated_at ? (
        <p className='text-muted-foreground text-sm'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </p>
      ) : null}
    </section>
  )
}
