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
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { StatusProvider } from '../../../context/Status';
import { ThemeProvider } from '../../../context/Theme';
import { API } from '../../../helpers/api';
import Home from '..';

const download = vi.hoisted(() => ({ attempted: false }));
vi.mock('../ProviderLogos', () => {
  download.attempted = true;
  throw new Error('Artwork chunk unavailable');
});

test('a failed provider artwork download leaves the default homepage and console link usable', async () => {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: 'zh-CN',
    resources: { 'zh-CN': { translation: {} } },
  });
  vi.spyOn(API, 'get').mockResolvedValue({ data: { success: true, data: '' } });
  const view = render(
    <MemoryRouter>
      <I18nextProvider i18n={i18n}>
        <StatusProvider>
          <ThemeProvider>
            <Home />
          </ThemeProvider>
        </StatusProvider>
      </I18nextProvider>
    </MemoryRouter>,
  );
  try {
    await waitFor(() => expect(download.attempted).toBe(true));
    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
    expect(screen.getByRole('link', { name: /获取密钥/ })).toHaveAttribute(
      'href',
      '/console',
    );
  } finally {
    view.unmount();
  }
});
