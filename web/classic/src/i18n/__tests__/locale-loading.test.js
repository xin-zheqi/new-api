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

import { createInstance } from 'i18next';
import { describe, expect, it } from 'vitest';

import { localeBackend } from '../locale-backend';
import { requestLanguageChange } from '../language';
import zhCN from '../locales/zh-CN.json';

describe('classic interface language loading', () => {
  it('loads the initial language and switches languages without fetching unrelated packs', async () => {
    const instance = createInstance().use(localeBackend);
    await instance.init({
      lng: 'fr',
      fallbackLng: 'zh-CN',
      supportedLngs: ['zh-CN', 'zh-TW', 'en', 'fr', 'ja', 'ru', 'vi'],
      resources: { 'zh-CN': zhCN },
      partialBundledLanguages: true,
      load: 'currentOnly',
    });

    expect(instance.t('登录')).toBe('Se connecter');
    expect(instance.hasResourceBundle('zh-CN', 'translation')).toBe(true);
    expect(instance.hasResourceBundle('en', 'translation')).toBe(false);
    expect(instance.hasResourceBundle('ja', 'translation')).toBe(false);

    await requestLanguageChange(instance, 'en');
    expect(instance.t('登录')).toBe('Sign in');
    expect(instance.hasResourceBundle('ja', 'translation')).toBe(false);
    for (const [language, translation] of [
      ['zh-TW', '登錄'],
      ['ja', 'ログイン'],
      ['ru', 'Войти'],
      ['vi', 'Đăng nhập'],
    ]) {
      await requestLanguageChange(instance, language);
      expect(instance.t('登录')).toBe(translation);
    }
    await requestLanguageChange(instance, 'zh-CN');
    expect(instance.t('登录')).toBe('登录');
  });
});
