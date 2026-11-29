import axios from 'axios'

import type { Session } from './types'

// This panel has an independent cookie and never uses the business API token.
export const panelApi = axios.create({
  baseURL: '/backup/api',
  withCredentials: true,
  timeout: 15_000,
  headers: { Accept: 'application/json' },
})

panelApi.interceptors.response.use(undefined, (error: unknown) => {
  if (
    axios.isAxiosError(error) &&
    error.response?.status === 401 &&
    error.config?.url !== '/login'
  ) {
    window.dispatchEvent(new Event('panel-session-expired'))
  }
  return Promise.reject(error)
})

export async function readSession(): Promise<Session | null> {
  try {
    return (await panelApi.get<Session>('/session')).data
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) return null
    throw error
  }
}

export function formatBytes(value: number | null): string {
  if (value === null) return '—'
  if (value < 1024) return `${value} B`
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4)
  return `${(value / 1024 ** index).toFixed(1)} ${['B', 'KiB', 'MiB', 'GiB', 'TiB'][index]}`
}

export function formatTime(value: string | null, locale: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale, { hour12: false })
}

export function formatDuration(value: number | null): string {
  if (value === null) return '—'
  const seconds = Math.round(value)
  return `${Math.floor(seconds / 3600)
    .toString()
    .padStart(2, '0')}:${Math.floor((seconds % 3600) / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
}
