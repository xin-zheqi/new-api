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

import type { BackendModule, ResourceLanguage } from 'i18next'

// Explicit imports keep every language in its own hashed, browser-cacheable
// chunk. Only the selected language is fetched; English stays bundled as fallback.
const localeLoaders: Record<
  string,
  () => Promise<{ default: ResourceLanguage }>
> = {
  zhCN: () => import('./locales/zh.json'),
  zhTW: () => import('./locales/zh-TW.json'),
  fr: () => import('./locales/fr.json'),
  ru: () => import('./locales/ru.json'),
  ja: () => import('./locales/ja.json'),
  vi: () => import('./locales/vi.json'),
}

export const localeBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, namespace, callback) {
    const load = localeLoaders[language]
    if (namespace !== 'translation' || !load) {
      callback(
        new Error(`Unsupported interface locale: ${language}/${namespace}`),
        false
      )
      return
    }
    void load().then(
      // i18next requires this callback API for backend resource delivery.
      // eslint-disable-next-line promise/no-callback-in-promise
      (module) => callback(null, module.default.translation),
      // A failed optional language must leave the bundled fallback usable.
      // Passing false prevents automatic retries from delaying initialization.
      (error: unknown) =>
        // eslint-disable-next-line promise/no-callback-in-promise
        callback(
          error instanceof Error ? error : new Error(String(error)),
          false
        )
    )
  },
}
