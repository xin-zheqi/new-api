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

import { channelURLDefaults } from '../../../../shared/channel-url-providers'

export const MULTI_URL_CHANNEL_TYPES = channelURLDefaults
export const MAX_CHANNEL_URLS = 16
export const CHANNEL_URL_STRATEGIES = {
  random: 'Random',
  round_robin: 'Round robin',
  latency: 'Lowest latency',
} as const
export type ChannelURLStrategy = keyof typeof CHANNEL_URL_STRATEGIES

export function normalizeChannelURL(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** Alternative entrances must preserve the provider's path prefix. */
export function isValidChannelURL(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}

export function hasMultipleChannelURLs(setting?: string | null): boolean {
  if (!setting) return false
  try {
    const parsed = JSON.parse(setting)
    return Array.isArray(parsed.base_urls) && parsed.base_urls.length > 0
  } catch {
    return false
  }
}
