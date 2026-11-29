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
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../../helpers/api';
import { StatusContext } from '../../../../context/Status';
import SettingsHeaderNavModules from '../SettingsHeaderNavModules';

// Provider artwork is unrelated to navigation settings; keep the test focused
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

beforeEach(() => {
  vi.spyOn(API, 'put').mockResolvedValue({ data: { success: true } });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function renderNavigation(config = {}) {
  const dispatch = vi.fn();
  render(
    <StatusContext.Provider value={[{ status: {} }, dispatch]}>
      <SettingsHeaderNavModules
        options={{ HeaderNavModules: JSON.stringify(config) }}
      />
    </StatusContext.Provider>,
  );
  return {
    toggle: screen.getByRole('switch', { name: 'Homepage immersive mode' }),
    dispatch,
  };
}

test('legacy settings leave immersive mode disabled and saving preserves other navigation values', async () => {
  const interaction = userEvent.setup();
  const { toggle, dispatch } = renderNavigation({
    home: false,
    pricing: { enabled: true, requireAuth: true },
    customNavigation: { enabled: false },
  });
  expect(toggle).not.toBeChecked();
  await interaction.click(toggle);
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());

  const request = vi.mocked(API.put).mock.calls[0][1];
  expect(request.key).toBe('HeaderNavModules');
  expect(JSON.parse(request.value)).toMatchObject({
    home: false,
    homeImmersive: true,
    pricing: { enabled: true, requireAuth: true },
    customNavigation: { enabled: false },
  });
  expect(dispatch).toHaveBeenCalledWith({
    type: 'set',
    payload: { HeaderNavModules: request.value },
  });
});

test('resetting the navigation disables immersive mode until explicitly saved', async () => {
  const interaction = userEvent.setup();
  const { toggle } = renderNavigation({ homeImmersive: true });
  await waitFor(() => expect(toggle).toBeChecked());
  await interaction.click(screen.getByRole('button', { name: '重置为默认' }));
  expect(toggle).not.toBeChecked();
  expect(API.put).not.toHaveBeenCalled();
});

test('a failed save preserves the immersive selection and allows retrying', async () => {
  vi.mocked(API.put).mockResolvedValueOnce({
    data: { success: false, message: 'Cannot save navigation' },
  });
  const interaction = userEvent.setup();
  const { toggle, dispatch } = renderNavigation();
  await interaction.click(toggle);
  const save = screen.getByRole('button', { name: '保存设置' });
  await interaction.click(save);
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存设置' })).toBeEnabled(),
  );
  expect(toggle).toBeChecked();
  expect(dispatch).not.toHaveBeenCalled();
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(2));
  expect(dispatch).toHaveBeenCalledOnce();
});
