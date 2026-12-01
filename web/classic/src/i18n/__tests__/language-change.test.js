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

import { requestLanguageChange } from '../language';

async function createLanguageFixture() {
  const downloads = new Map();
  const instance = createInstance().use({
    type: 'backend',
    init() {},
    read(language, namespace, callback) {
      downloads.set(language, callback);
    },
  });
  await instance.init({
    lng: 'zh-CN',
    fallbackLng: 'zh-CN',
    supportedLngs: ['zh-CN', 'fr', 'ja'],
    resources: { 'zh-CN': { translation: { greeting: '你好' } } },
    partialBundledLanguages: true,
    load: 'currentOnly',
  });
  return { instance, downloads };
}

describe('classic language selection', () => {
  it('keeps the latest language when an earlier download finishes afterward', async () => {
    const { instance, downloads } = await createLanguageFixture();

    const french = requestLanguageChange(instance, 'fr');
    const japanese = requestLanguageChange(instance, 'ja');
    downloads.get('ja')(null, { greeting: 'こんにちは' });
    await japanese;
    expect(instance.t('greeting')).toBe('こんにちは');

    downloads.get('fr')(null, { greeting: 'Bonjour' });
    await french;
    expect(instance.language).toBe('ja');
    expect(instance.t('greeting')).toBe('こんにちは');
  });

  it('keeps a newly selected bundled language while an older download completes', async () => {
    const { instance, downloads } = await createLanguageFixture();

    const french = requestLanguageChange(instance, 'fr');
    await requestLanguageChange(instance, 'zh_cn');
    expect(instance.language).toBe('zh-CN');

    downloads.get('fr')(null, { greeting: 'Bonjour' });
    await french;
    expect(instance.language).toBe('zh-CN');
    expect(instance.t('greeting')).toBe('你好');
  });

  it('uses the bundled fallback when the latest selected language fails to load', async () => {
    const { instance, downloads } = await createLanguageFixture();

    const japanese = requestLanguageChange(instance, 'ja');
    downloads.get('ja')(null, { greeting: 'こんにちは' });
    await japanese;

    const french = requestLanguageChange(instance, 'fr');
    downloads.get('fr')(new Error('Language chunk unavailable'), false);
    await french;
    expect(instance.t('greeting')).toBe('你好');
    expect(instance.hasResourceBundle('fr', 'translation')).toBe(false);
  });
});
