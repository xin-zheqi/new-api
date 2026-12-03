/*
Copyright (C) 2025 QuantumNous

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

import { channelURLDefaults } from '../../../../../../shared/channel-url-providers';

export const MULTI_URL_CHANNEL_TYPES = channelURLDefaults;
export const MAX_CHANNEL_URLS = 16;
export const CHANNEL_URL_STRATEGIES = {
  random: 'Random',
  round_robin: 'Round robin',
  latency: 'Lowest latency',
};

export function channelURLFormValues(raw) {
  try {
    const setting = JSON.parse(raw || '{}');
    return {
      base_urls: Array.isArray(setting.base_urls)
        ? setting.base_urls.filter((url) => typeof url === 'string')
        : [],
      base_url_strategy: ['random', 'round_robin', 'latency'].includes(
        setting.base_url_strategy,
      )
        ? setting.base_url_strategy
        : 'random',
    };
  } catch {
    return { base_urls: [], base_url_strategy: 'random' };
  }
}

export function serializeChannelURLs(type, primary, extras, strategy) {
  if (!MULTI_URL_CHANNEL_TYPES.has(type) || !extras?.length) return {};
  if (extras.length >= MAX_CHANNEL_URLS)
    throw new Error('A channel supports at most 16 URLs.');
  const urls = [primary || channelURLDefaults.get(type) || '', ...extras].map(
    (value) => value.trim().replace(/\/+$/, ''),
  );
  const seen = new Set();
  for (const value of urls) {
    let url;
    try {
      url = new URL(value);
    } catch {
      /* validation below */
    }
    if (
      !url ||
      !['http:', 'https:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        'Enter an HTTP(S) URL without credentials, query parameters or fragments.',
      );
    }
    if (seen.has(value)) throw new Error('Channel URLs must be unique.');
    seen.add(value);
  }
  return { base_urls: urls.slice(1), base_url_strategy: strategy || 'random' };
}
