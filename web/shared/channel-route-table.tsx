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
import { useEffect, useReducer } from 'react'

export interface RouteObservation {
  url: string
  latency_ms?: number
  status:
    | 'unknown'
    | 'reachable'
    | 'blocked'
    | 'server_error'
    | 'unreachable'
    | 'redirect'
  http_status?: number
  checked_at?: number
  error?: string
}

const observations = {
  unknown: 'Not measured',
  reachable: 'Reachable',
  blocked: 'HTTP restricted',
  server_error: 'Upstream error',
  unreachable: 'Unreachable',
  redirect: 'Redirect',
}
const errors: Record<string, string> = {
  connection_failed: 'Connection failed',
  dns_failed: 'DNS lookup failed',
  timeout: 'Probe timed out',
}

const freshForMs = 180_000 // Match channelURLStaleAfter in the node monitor.
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
})

export function ChannelRouteTable(props: {
  status: {
    strategy: string
    preferred_url?: string
    last_used_url?: string
    urls: RouteObservation[]
  }
  disabled: boolean
  measure: (url: string) => void
  t: (key: string, options?: { number: number }) => string
}) {
  const { status, t } = props
  const now = Date.now()
  const today = new Date(now).toDateString()
  // Age the displayed snapshot without polling the server or starting one timer per row.
  const [, tick] = useReducer((value: number) => value + 1, 0)
  let nextExpiry = Infinity
  for (const item of status.urls) {
    const expires = (item.checked_at || 0) * 1000 + freshForMs
    if (expires > now) nextExpiry = Math.min(nextExpiry, expires)
  }
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = setTimeout(tick, Math.max(0, nextExpiry - Date.now()) + 1)
    return () => clearTimeout(timer)
  }, [nextExpiry])

  return (
    <div className='route-results'>
      <table className='route-table' role='table' aria-label={t('URL routes')}>
        <thead role='rowgroup'>
          <tr role='row'>
            <th scope='col'>{t('Base URL')}</th>
            <th scope='col'>{t('Status')}</th>
            <th scope='col' className='route-numeric'>
              {t('Latency')}
            </th>
            <th scope='col'>{t('Last checked')}</th>
            <th scope='col' className='route-numeric'>
              {t('Actions')}
            </th>
          </tr>
        </thead>
        <tbody role='rowgroup'>
          {status.urls.map((item, index) => {
            const checked = item.checked_at
              ? new Date(item.checked_at * 1000)
              : null
            const stale =
              checked !== null && now - checked.getTime() >= freshForMs
            // A remote snapshot can age in transit or come from a not-yet-upgraded node.
            const preferred =
              status.strategy === 'latency' &&
              status.preferred_url === item.url &&
              item.status === 'reachable' &&
              !item.error &&
              checked !== null &&
              !stale
            const recent =
              status.strategy !== 'latency' && status.last_used_url === item.url
            const latency =
              checked &&
              !item.error &&
              item.status !== 'unknown' &&
              item.status !== 'unreachable'
                ? item.latency_ms
                : undefined
            return (
              <tr
                key={item.url}
                role='row'
                data-preferred={preferred || undefined}
              >
                <th scope='row' role='rowheader' className='route-endpoint'>
                  <span className='route-address' dir='ltr'>
                    {item.url}
                  </span>
                  {(preferred || recent) && (
                    <span
                      className='route-choice'
                      data-preferred={preferred || undefined}
                    >
                      {preferred
                        ? t('Preferred on this node')
                        : t('Last selected on this node')}
                    </span>
                  )}
                </th>
                <td role='cell' className='route-observation'>
                  <span
                    className='route-state'
                    data-state={item.error ? 'unreachable' : item.status}
                  >
                    {item.error
                      ? t(errors[item.error] || 'Probe failed')
                      : t(observations[item.status] || 'Not measured')}
                  </span>
                  {item.http_status ? (
                    <span className='route-http'>HTTP {item.http_status}</span>
                  ) : null}
                </td>
                <td role='cell' className='route-latency'>
                  <strong data-measured={latency != null || undefined}>
                    {latency == null ? '—' : `${Math.round(latency)} ms`}
                  </strong>
                </td>
                <td role='cell' className='route-time'>
                  {checked ? (
                    <>
                      <span className='route-mobile-caption' aria-hidden='true'>
                        {t('Last checked')}{' '}
                      </span>
                      <time
                        dateTime={checked.toISOString()}
                        title={checked.toLocaleString()}
                      >
                        {checked.toDateString() !== today &&
                          `${dayFormat.format(checked)} `}
                        {timeFormat.format(checked)}
                      </time>
                      {stale && (
                        <span className='route-expired'>
                          {t('Measurement expired')}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className='route-time-empty' aria-hidden='true'>
                      —
                    </span>
                  )}
                </td>
                <td role='cell' className='route-command'>
                  <button
                    type='button'
                    className='route-action route-measure'
                    disabled={props.disabled}
                    aria-label={t('Measure URL {{number}}', {
                      number: index + 1,
                    })}
                    onClick={() => props.measure(item.url)}
                  >
                    {t('Measure latency')}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
