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
import { expect, it, vi } from 'vitest';

import { localeBackend } from '../locale-backend';
import zhCN from '../locales/zh-CN.json';

vi.mock('../locales/fr.json', () => {
  throw new Error('Language chunk unavailable');
});

it('opens with Chinese fallback when the selected language chunk fails', async () => {
  const instance = createInstance().use(localeBackend);
  await instance.init({
    lng: 'fr',
    fallbackLng: 'zh-CN',
    supportedLngs: ['zh-CN', 'fr'],
    resources: { 'zh-CN': zhCN },
    partialBundledLanguages: true,
    load: 'currentOnly',
  });

  expect(instance.isInitialized).toBe(true);
  expect(instance.t('登录')).toBe('登录');
  expect(instance.hasResourceBundle('fr', 'translation')).toBe(false);
});
