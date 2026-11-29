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
import { api } from '@/lib/api'

import type { UpstreamRiskFilters, UpstreamRiskList } from './types'

export function upstreamRiskQuery(
  filters: UpstreamRiskFilters
): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  return params
}

export async function getUpstreamRiskRecords(
  filters: UpstreamRiskFilters,
  page: number,
  pageSize: number,
  signal?: AbortSignal
): Promise<UpstreamRiskList> {
  const params = upstreamRiskQuery(filters)
  params.set('page', String(page))
  params.set('page_size', String(pageSize))
  const response = await api.get<{
    success: boolean
    message?: string
    data: UpstreamRiskList
  }>(`/api/upstream-risk?${params}`, { signal, disableDuplicate: true })
  if (!response.data.success) {
    throw new Error(
      response.data.message || 'Unable to load upstream risk records'
    )
  }
  return response.data.data
}

export async function getUpstreamRiskDownload(
  path: string,
  signal: AbortSignal
): Promise<{
  stream: ReadableStream<Uint8Array>
  filename: string
  contentType: string
}> {
  const response = await api.get<ReadableStream<Uint8Array>>(path, {
    adapter: 'fetch',
    responseType: 'stream',
    signal,
    timeout: 0,
    disableDuplicate: true,
    skipBusinessError: true,
    skipErrorHandler: true,
    validateStatus: (status) =>
      (status >= 200 && status < 300) || status === 413,
  })
  if (response.status === 413) {
    await response.data?.cancel?.()
    throw new Error('Export is too large; narrow the filters and try again')
  }
  const contentType = String(response.headers['content-type'] || '')
  if (
    !response.data?.getReader ||
    (!contentType.includes('application/zip') &&
      !contentType.includes('text/plain'))
  ) {
    await response.data?.cancel?.()
    throw new Error('Unable to download upstream risk records')
  }
  const disposition = String(response.headers['content-disposition'] || '')
  const match = /filename="?([^";]+)"?/.exec(disposition)
  const filename = match?.[1]?.replaceAll(/[\\/:*?"<>|\r\n]/g, '_') || ''
  return { stream: response.data, filename, contentType }
}
