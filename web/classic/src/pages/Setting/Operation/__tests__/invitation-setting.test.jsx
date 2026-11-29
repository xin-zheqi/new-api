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
import SettingsCreditLimit from '../SettingsCreditLimit';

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

function renderSettings(extra = {}) {
  const refresh = vi.fn();
  render(
    <SettingsCreditLimit
      options={{
        QuotaForNewUser: '0',
        PreConsumedQuota: '500',
        QuotaForInviter: '2000',
        QuotaForInvitee: '1000',
        'payment_setting.compliance_confirmed': true,
        'quota_setting.enable_free_model_pre_consume': true,
        ...extra,
      }}
      refresh={refresh}
    />,
  );
  return {
    toggle: screen.getByRole('switch', { name: 'Invitation rewards' }),
    refresh,
  };
}

test('missing legacy option defaults to enabled and disabling only saves the switch', async () => {
  const user = userEvent.setup();
  const { toggle, refresh } = renderSettings();
  await waitFor(() => expect(toggle).toBeChecked());
  await user.click(toggle);
  await user.click(screen.getByRole('button', { name: '保存额度设置' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(API.put).toHaveBeenCalledOnce();
  expect(API.put).toHaveBeenCalledWith('/api/option/', {
    key: 'InvitationRewardEnabled',
    value: 'false',
  });
});

test('disabled option can be reenabled without resetting configured reward amounts', async () => {
  const user = userEvent.setup();
  const { toggle, refresh } = renderSettings({
    InvitationRewardEnabled: false,
  });
  expect(toggle).not.toBeChecked();
  await user.click(toggle);
  await user.click(screen.getByRole('button', { name: '保存额度设置' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(API.put).toHaveBeenCalledOnce();
  expect(API.put).toHaveBeenCalledWith('/api/option/', {
    key: 'InvitationRewardEnabled',
    value: 'true',
  });
});

test('a rejected save keeps the selected switch and supports retry', async () => {
  API.put.mockResolvedValueOnce({ data: { success: false } });
  const user = userEvent.setup();
  const { toggle, refresh } = renderSettings({ InvitationRewardEnabled: true });
  await user.click(toggle);
  await user.click(screen.getByRole('button', { name: '保存额度设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
  expect(refresh).not.toHaveBeenCalled();
  expect(toggle).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: '保存额度设置' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(API.put).toHaveBeenCalledTimes(2);
});
