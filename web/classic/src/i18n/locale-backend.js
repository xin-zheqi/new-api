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

// Keep optional languages in independent chunks; the Chinese fallback remains
// bundled so a language download failure cannot prevent the app from opening.
const localeLoaders = {
  en: () => import('./locales/en.json'),
  'zh-TW': () => import('./locales/zh-TW.json'),
  fr: () => import('./locales/fr.json'),
  ru: () => import('./locales/ru.json'),
  ja: () => import('./locales/ja.json'),
  vi: () => import('./locales/vi.json'),
};

export const localeBackend = {
  type: 'backend',
  init() {},
  read(language, namespace, callback) {
    const load = localeLoaders[language];
    if (namespace !== 'translation' || !load) {
      callback(
        new Error(`Unsupported interface locale: ${language}/${namespace}`),
        false,
      );
      return;
    }
    void load().then(
      (module) => callback(null, module.default.translation),
      // Do not hold app startup on automatic retries of an optional language.
      (error) =>
        callback(
          error instanceof Error ? error : new Error(String(error)),
          false,
        ),
    );
  },
};
