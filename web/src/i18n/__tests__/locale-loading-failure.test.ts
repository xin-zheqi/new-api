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

import { createInstance } from 'i18next'
import { expect, it, vi } from 'vitest'

import { localeBackend } from '../locale-backend'
import en from '../locales/en.json'

// Chunk downloads can fail after a deployment or while offline. The optional
// resource boundary is mocked, while the actual i18next/backend path still runs.
vi.mock('../locales/fr.json', () => {
  throw new Error('Language chunk unavailable')
})

it('opens with English fallback when the selected language chunk fails', async () => {
  const instance = createInstance().use(localeBackend)
  await instance.init({
    lng: 'fr',
    fallbackLng: 'en',
    supportedLngs: ['en', 'fr'],
    resources: { en },
    partialBundledLanguages: true,
    load: 'currentOnly',
  })

  expect(instance.isInitialized).toBe(true)
  expect(instance.t('Sign In')).toBe('Sign In')
  expect(instance.hasResourceBundle('fr', 'translation')).toBe(false)
})
