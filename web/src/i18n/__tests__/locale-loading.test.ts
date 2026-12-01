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
import { describe, expect, it } from 'vitest'

import { localeBackend } from '../locale-backend'
import en from '../locales/en.json'

describe('interface language loading', () => {
  it('initializes the selected language without loading unrelated languages', async () => {
    const instance = createInstance().use(localeBackend)
    await instance.init({
      lng: 'fr',
      fallbackLng: 'en',
      supportedLngs: ['en', 'fr', 'zhCN', 'zhTW', 'ja', 'ru', 'vi'],
      resources: { en },
      partialBundledLanguages: true,
      load: 'currentOnly',
    })

    expect(instance.t('Sign In')).toBe('Se connecter')
    expect(instance.hasResourceBundle('en', 'translation')).toBe(true)
    expect(instance.hasResourceBundle('ja', 'translation')).toBe(false)
    expect(instance.hasResourceBundle('zhCN', 'translation')).toBe(false)

    await instance.changeLanguage('zhCN')

    expect(instance.t('Sign In')).toBe('登录')
    expect(instance.hasResourceBundle('ja', 'translation')).toBe(false)
    for (const [language, translation] of [
      ['zhTW', '登入'],
      ['ja', 'ログイン'],
      ['ru', 'Войти'],
      ['vi', 'Đăng nhập'],
    ]) {
      await instance.changeLanguage(language)
      expect(instance.t('Sign In')).toBe(translation)
    }
    await instance.changeLanguage('en')
    expect(instance.t('Sign In')).toBe('Sign In')
  })

  it('keeps the bundled fallback usable when a requested namespace is unsupported', async () => {
    const instance = createInstance().use(localeBackend)
    await instance.init({
      lng: 'fr',
      fallbackLng: 'en',
      resources: { en },
      partialBundledLanguages: true,
      ns: ['translation', 'unknown'],
      defaultNS: 'translation',
      load: 'currentOnly',
    })

    expect(instance.t('Sign In')).toBe('Se connecter')
    expect(instance.getFixedT('en')('Sign In')).toBe('Sign In')
  })
})
