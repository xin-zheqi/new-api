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
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { API } from '../../../helpers/api';
import { StatusContext } from '../../../context/Status';
import { ThemeProvider } from '../../../context/Theme';
import Home from '..';

// Provider artwork is unrelated to immersive layout; keep the test focused
// and avoid loading its browser-only emoji data.
vi.mock('@lobehub/icons', () => {
  const Icon = () => null;
  Icon.Color = Icon;
  Icon.Combine = Icon;
  const providers =
    'OpenAI Claude Gemini Moonshot Zhipu Qwen DeepSeek Minimax Wenxin Spark Midjourney Hunyuan Cohere Cloudflare Ai360 Yi Jina Mistral XAI Ollama Doubao Suno Xinference OpenRouter Dify Coze SiliconCloud FastGPT Kling Jimeng Perplexity Replicate';
  return Object.fromEntries(providers.split(' ').map((name) => [name, Icon]));
});

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function renderHome(immersive, content, notice = '') {
  vi.spyOn(API, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url === '/api/home_page_content' ? content : notice,
    },
  }));
  return render(
    <MemoryRouter>
      <StatusContext.Provider
        value={[
          {
            status: {
              HeaderNavModules: JSON.stringify({ homeImmersive: immersive }),
            },
          },
          vi.fn(),
        ]}
      >
        <ThemeProvider>
          <Home />
        </ThemeProvider>
      </StatusContext.Provider>
    </MemoryRouter>,
  );
}

test.each([true, false])(
  'custom content uses immersive=%s without retaining the header gap when enabled',
  async (immersive) => {
    const view = renderHome(immersive, '<h1>Custom landing page</h1>');
    let host;
    await waitFor(() => {
      host = [...view.container.querySelectorAll('div')].find((element) =>
        element.shadowRoot?.textContent.includes('Custom landing page'),
      );
      expect(host).toBeDefined();
    });
    expect(host.classList.contains('mt-[60px]')).toBe(!immersive);
  },
);

test('immersive external home content remains full screen', async () => {
  renderHome(true, 'https://example.com/custom-home');
  const frame = await screen.findByTitle('首页');
  expect(frame).toHaveAttribute('src', 'https://example.com/custom-home');
  expect(frame).toHaveClass('h-screen');
});

test('immersive mode preserves the existing homepage notice dialog', async () => {
  renderHome(true, '<h1>Custom landing page</h1>', 'Service notice');
  expect(await screen.findByRole('dialog')).toBeVisible();
});
