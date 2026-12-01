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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Toast } from '@douyinfe/semi-ui';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../../helpers/api';
import { UserContext } from '../../../../context/User';
import EditChannelModal from '../modals/EditChannelModal';

// Provider artwork loads browser-only dependencies unrelated to the channel form.
vi.mock('@lobehub/icons', () => {
  const Icon = () => null;
  Icon.Color = Icon;
  Icon.Combine = Icon;
  return Object.fromEntries(
    'OpenAI Claude Gemini Moonshot Zhipu Qwen DeepSeek Minimax Wenxin Spark Midjourney Hunyuan Cohere Cloudflare Ai360 Yi Jina Mistral XAI Ollama Doubao Suno Xinference OpenRouter Dify Coze SiliconCloud FastGPT Kling Jimeng Perplexity Replicate'
      .split(' ')
      .map((name) => [name, Icon]),
  );
});

const existingSettings = {
  reasoning_content_repair: true,
  tool_output_repair: true,
  reasoning_effort_mapping: { xhigh: 'max' },
};
const originalIntersectionObserver = globalThis.IntersectionObserver;

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: {} } } }),
);

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(API, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/models')
      return { data: { success: true, data: [{ id: 'gpt-4o-mini' }] } };
    if (url === '/api/group/')
      return { data: { success: true, data: ['default'] } };
    if (url === '/api/prefill_group?type=model')
      return { data: { success: true, data: [] } };
    if (url === '/api/user/2fa/status' || url === '/api/user/passkey')
      return { data: { success: true, data: { enabled: false } } };
    throw new Error('Unexpected request: ' + url);
  });
  vi.spyOn(API, 'put').mockResolvedValue({ data: { success: true } });
  vi.spyOn(API, 'post').mockResolvedValue({ data: { success: true } });
});

afterEach(async () => {
  cleanup();
  await act(async () => Toast.destroyAll());
  globalThis.IntersectionObserver = originalIntersectionObserver;
});

function renderChannelForm(rpmLimit = 60) {
  const baseGet = API.get.getMockImplementation();
  const channel = {
    id: 123,
    type: 43,
    name: 'RPM fixture',
    key: '',
    status: 1,
    base_url: 'https://example.test',
    models: 'gpt-4o-mini',
    group: 'default',
    model_mapping: '',
    param_override: '',
    header_override: '',
    status_code_mapping: '',
    error_message_mapping: '',
    priority: 0,
    weight: 0,
    settings: JSON.stringify({
      ...existingSettings,
      rpm_limit: rpmLimit,
    }),
  };
  API.get.mockImplementation(async (url, ...args) =>
    url === '/api/channel/123'
      ? { data: { success: true, data: structuredClone(channel) } }
      : baseGet(url, ...args),
  );
  return render(
    <UserContext.Provider value={[{ user: { role: 100 } }, vi.fn()]}>
      <EditChannelModal
        visible
        editingChannel={{ id: 123 }}
        handleClose={vi.fn()}
        refresh={vi.fn()}
      />
    </UserContext.Provider>,
  );
}

test('an existing limit loads in advanced settings and edits without losing other settings', async () => {
  renderChannelForm();
  const limit = await screen.findByRole('spinbutton', {
    name: 'Channel RPM limit',
  });
  expect(limit).toHaveValue('60');
  fireEvent.change(limit, { target: { value: '120' } });
  fireEvent.blur(limit);
  fireEvent.click(screen.getByRole('button', { name: /提交/ }));
  await waitFor(() => expect(API.put).toHaveBeenCalled());
  const payload = API.put.mock.calls[0][1];
  expect(JSON.parse(payload.settings)).toMatchObject({
    ...existingSettings,
    rpm_limit: 120,
  });
  expect(payload).not.toHaveProperty('rpm_limit');
});

test('setting zero removes a saved limit while preserving other settings', async () => {
  renderChannelForm();
  const limit = await screen.findByRole('spinbutton', {
    name: 'Channel RPM limit',
  });
  fireEvent.change(limit, { target: { value: '0' } });
  fireEvent.blur(limit);
  fireEvent.click(screen.getByRole('button', { name: /提交/ }));
  await waitFor(() => expect(API.put).toHaveBeenCalled());
  const settings = JSON.parse(API.put.mock.calls[0][1].settings);
  expect(settings).not.toHaveProperty('rpm_limit');
  expect(settings).toMatchObject(existingSettings);
});

test('a fractional limit is rejected before a channel update', async () => {
  renderChannelForm();
  const limit = await screen.findByRole('spinbutton', {
    name: 'Channel RPM limit',
  });
  fireEvent.change(limit, { target: { value: '1.5' } });
  fireEvent.blur(limit);
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: /提交/ })),
  );
  expect(
    await screen.findByText(
      '错误：Channel RPM limit must be an integer between 0 and 100000.',
    ),
  ).toBeVisible();
  expect(API.put).not.toHaveBeenCalled();
});

test('a new channel can configure an RPM limit before creating it', async () => {
  render(
    <UserContext.Provider value={[{ user: { role: 100 } }, vi.fn()]}>
      <EditChannelModal
        visible
        editingChannel={{}}
        handleClose={vi.fn()}
        refresh={vi.fn()}
      />
    </UserContext.Provider>,
  );
  fireEvent.change(await screen.findByLabelText('名称'), {
    target: { value: 'New RPM fixture' },
  });
  fireEvent.change(screen.getByLabelText('密钥'), {
    target: { value: 'sk-fixture' },
  });
  fireEvent.change(screen.getByLabelText('自定义模型名称'), {
    target: { value: 'gpt-4o-mini' },
  });
  fireEvent.click(screen.getByRole('button', { name: '填入', exact: true }));
  fireEvent.click(screen.getByText('高级设置'));
  const limit = await screen.findByRole('spinbutton', {
    name: 'Channel RPM limit',
  });
  expect(limit).toHaveValue('0');
  fireEvent.change(limit, { target: { value: '60' } });
  fireEvent.blur(limit);
  fireEvent.click(screen.getByRole('button', { name: /提交/ }));
  await waitFor(() => expect(API.post).toHaveBeenCalled());
  expect(JSON.parse(API.post.mock.calls[0][1].channel.settings).rpm_limit).toBe(
    60,
  );
});
