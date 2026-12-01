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
import '@testing-library/jest-dom/vitest';
import { Toast } from '@douyinfe/semi-ui';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

import { API } from '../../../../helpers/api';
import { useChannelsData } from '../../../../hooks/channels/useChannelsData';
import { getChannelsColumns } from '../ChannelsColumnDefs';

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

const fixture = {
  id: 41,
  type: 1,
  name: 'RPM fixture',
  status: 1,
  rpm_limited: true,
  group: 'default',
  models: 'model',
  other_info: '',
  settings: '{"rpm_limit":60}',
};

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(API, 'get').mockImplementation(async (url) => {
    if (url.startsWith('/api/channel/?')) {
      return {
        data: {
          success: true,
          data: { items: [structuredClone(fixture)], total: 1 },
        },
      };
    }
    return { data: { success: true, data: [] } };
  });
});
afterEach(async () => {
  cleanup();
  await act(async () => Toast.destroyAll());
});

function ChannelList() {
  const data = useChannelsData();
  const columns = getChannelsColumns(data).filter((column) =>
    ['status', 'operate'].includes(column.dataIndex),
  );
  return data.channels.map((channel) => (
    <section key={channel.id}>
      {columns.map((column) => (
        <div key={column.dataIndex}>
          {column.render(channel[column.dataIndex], channel, 0)}
        </div>
      ))}
    </section>
  ));
}

test('enabling an RPM-full channel clears the displayed limit and leaves disable available', async () => {
  const post = vi
    .spyOn(API, 'post')
    .mockResolvedValue({ data: { success: true, data: false } });
  render(<ChannelList />);
  expect(await screen.findByText('RPM limit reached')).toBeVisible();
  expect(screen.getByRole('button', { name: '禁用' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/channel/41/status', { status: 1 }),
  );
  await waitFor(() =>
    expect(screen.queryByText('RPM limit reached')).not.toBeInTheDocument(),
  );
  expect(screen.getByText('已启用')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: '启用' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '禁用' })).toBeVisible();
});

test('a rejected reset leaves the RPM status and enabled controls intact', async () => {
  vi.spyOn(API, 'post').mockResolvedValue({
    data: { success: false, message: 'Reset unavailable' },
  });
  render(<ChannelList />);
  await screen.findByText('RPM limit reached');
  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  expect(await screen.findByText('错误：Reset unavailable')).toBeVisible();
  expect(screen.getByText('RPM limit reached')).toBeVisible();
  expect(screen.getByRole('button', { name: '禁用' })).toBeVisible();
});

test('RPM fullness preserves multi-key counts without replacing disabled and scheduled states', () => {
  const columns = getChannelsColumns({
    t: (key) => key,
    COLUMN_KEYS: { STATUS: 'status' },
  });
  const status = columns.find((column) => column.dataIndex === 'status');
  const records = [
    {
      ...fixture,
      channel_info: {
        is_multi_key: true,
        multi_key_size: 3,
        multi_key_status_list: { 1: 3 },
      },
    },
    { ...fixture, id: 42, status: 2 },
    { ...fixture, id: 43, status: 3 },
    { ...fixture, id: 44, schedule_active: false },
  ];
  render(
    <>
      {records.map((record) => (
        <div key={record.id}>{status.render(record.status, record, 0)}</div>
      ))}
    </>,
  );
  expect(screen.getByText('RPM limit reached (2/3)')).toBeVisible();
  expect(screen.getByText('已禁用')).toBeVisible();
  expect(screen.getByText('自动禁用')).toBeVisible();
  expect(screen.getByText('Scheduled pause')).toBeVisible();
});
