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
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../../helpers/api';
import { StatusContext, StatusProvider } from '../../../../context/Status';
import OperationSetting from '../../../../components/settings/OperationSetting';
import SettingsHeaderNavModules from '../SettingsHeaderNavModules';
import SettingsSidebarModulesAdmin from '../SettingsSidebarModulesAdmin';

// Other operation-setting sections have independent option contracts and do
// not participate in the navigation save coordinator.
vi.mock('../SettingsGeneral', () => ({ default: () => null }));
vi.mock('../SettingsSensitiveWords', () => ({ default: () => null }));
vi.mock('../SettingsLog', () => ({ default: () => null }));
vi.mock('../SettingsMonitoring', () => ({ default: () => null }));
vi.mock('../SettingsCreditLimit', () => ({ default: () => null }));
vi.mock('../SettingsCheckin', () => ({ default: () => null }));
vi.mock('../SettingsLottery', () => ({ default: () => null }));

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
  const view = render(
    <StatusContext.Provider value={[{ status: {} }, dispatch]}>
      <SettingsHeaderNavModules
        options={{ HeaderNavModules: JSON.stringify(config) }}
      />
    </StatusContext.Provider>,
  );
  return {
    ...view,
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

test('catalog visibility and authentication belong to sidebar settings, not header settings', async () => {
  const config = { pricing: { enabled: true, requireAuth: true } };
  const options = { HeaderNavModules: JSON.stringify(config) };
  const header = render(
    <StatusContext.Provider value={[{ status: {} }, vi.fn()]}>
      <SettingsHeaderNavModules options={options} />
    </StatusContext.Provider>,
  );
  expect(
    screen.queryByRole('switch', { name: '模型广场' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('switch', { name: '需要登录访问' }),
  ).not.toBeInTheDocument();
  header.unmount();
  render(
    <StatusContext.Provider value={[{ status: {} }, vi.fn()]}>
      <SettingsSidebarModulesAdmin options={options} />
    </StatusContext.Provider>,
  );
  expect(screen.getByRole('switch', { name: '模型广场' })).toBeChecked();
  expect(screen.getByRole('switch', { name: '需要登录访问' })).toBeChecked();
});

test('resetting the header and saving preserves catalog permissions and unrelated persisted values', async () => {
  const interaction = userEvent.setup();
  renderNavigation({
    home: false,
    pricing: { enabled: false, requireAuth: true },
    customNavigation: { enabled: false },
  });
  await interaction.click(screen.getByRole('button', { name: '重置为默认' }));
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
  expect(JSON.parse(vi.mocked(API.put).mock.calls[0][1].value)).toMatchObject({
    home: true,
    pricing: { enabled: false, requireAuth: true },
    customNavigation: { enabled: false },
  });
});

test('catalog-only updates retain an unsaved header draft and the header save uses the new catalog values', async () => {
  const interaction = userEvent.setup();
  const view = renderNavigation({ homeImmersive: false, pricing: true });
  await interaction.click(view.toggle);
  const updated = JSON.stringify({
    homeImmersive: false,
    pricing: { enabled: false, requireAuth: true },
  });
  view.rerender(
    <StatusContext.Provider
      value={[{ status: { HeaderNavModules: updated } }, view.dispatch]}
    >
      <SettingsHeaderNavModules options={{ HeaderNavModules: updated }} />
    </StatusContext.Provider>,
  );
  expect(view.toggle).toBeChecked();
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
  expect(JSON.parse(vi.mocked(API.put).mock.calls[0][1].value)).toMatchObject({
    homeImmersive: true,
    pricing: { enabled: false, requireAuth: true },
  });
});

test('sidebar catalog changes preserve the latest header values and avoid rewriting an unchanged catalog', async () => {
  const interaction = userEvent.setup();
  const latestHeader = {
    home: false,
    homeImmersive: true,
    pricing: { enabled: true, requireAuth: false, customAccess: 'preserved' },
    customNavigation: { enabled: false },
  };
  const dispatch = vi.fn();
  render(
    <StatusContext.Provider
      value={[
        { status: { HeaderNavModules: JSON.stringify(latestHeader) } },
        dispatch,
      ]}
    >
      <SettingsSidebarModulesAdmin
        options={{ HeaderNavModules: JSON.stringify({ pricing: true }) }}
      />
    </StatusContext.Provider>,
  );
  await interaction.click(screen.getByRole('switch', { name: '需要登录访问' }));
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(2));
  const request = vi.mocked(API.put).mock.calls[1][1];
  expect(request.key).toBe('HeaderNavModules');
  expect(JSON.parse(request.value)).toEqual({
    ...latestHeader,
    pricing: { ...latestHeader.pricing, requireAuth: true },
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存设置' })).toBeEnabled(),
  );
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(3));
  expect(vi.mocked(API.put).mock.calls[2][1].key).toBe('SidebarModulesAdmin');
  expect(dispatch).toHaveBeenCalledWith({
    type: 'set',
    payload: expect.objectContaining({ HeaderNavModules: request.value }),
  });
});

test('a catalog save failure keeps the sidebar save visible and leaves the catalog draft retryable', async () => {
  vi.mocked(API.put)
    .mockResolvedValueOnce({ data: { success: true } })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Catalog update failed' },
    });
  const interaction = userEvent.setup();
  const dispatch = vi.fn();
  const refresh = vi.fn();
  const original = JSON.stringify({ home: false, pricing: true });
  render(
    <StatusContext.Provider
      value={[{ status: { HeaderNavModules: original } }, dispatch]}
    >
      <SettingsSidebarModulesAdmin
        options={{ HeaderNavModules: original }}
        refresh={refresh}
      />
    </StatusContext.Provider>,
  );
  await interaction.click(screen.getByRole('switch', { name: '需要登录访问' }));
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存设置' })).toBeEnabled(),
  );
  expect(screen.getByRole('switch', { name: '需要登录访问' })).toBeChecked();
  expect(dispatch).toHaveBeenCalledOnce();
  expect(dispatch.mock.calls[0][0].payload).toMatchObject({
    HeaderNavModules: original,
    SidebarModulesAdmin: expect.any(String),
  });
  expect(refresh).not.toHaveBeenCalled();
  await interaction.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(4));
  expect(
    JSON.parse(vi.mocked(API.put).mock.calls[3][1].value).pricing.requireAuth,
  ).toBe(true);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
});

test('an in-flight sidebar save blocks a header save until refreshed catalog settings can be preserved', async () => {
  const interaction = userEvent.setup();
  const persisted = {
    HeaderNavModules: JSON.stringify({
      home: false,
      pricing: { enabled: true, requireAuth: false },
    }),
    SidebarModulesAdmin: '{}',
  };
  let releaseSidebar;
  const sidebarPending = new Promise((resolve) => {
    releaseSidebar = resolve;
  });
  let releaseRefresh;
  const refreshPending = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const optionsResponse = {
    data: {
      success: true,
      data: Object.entries(persisted).map(([key, value]) => ({ key, value })),
    },
  };
  vi.spyOn(API, 'get')
    .mockResolvedValueOnce(optionsResponse)
    .mockImplementation(async () => {
      await refreshPending;
      return {
        data: {
          success: true,
          data: Object.entries(persisted).map(([key, value]) => ({
            key,
            value,
          })),
        },
      };
    });
  vi.mocked(API.put).mockImplementation(async (_, option) => {
    if (option.key === 'SidebarModulesAdmin') await sidebarPending;
    persisted[option.key] = option.value;
    return { data: { success: true } };
  });
  render(
    <StatusProvider>
      <OperationSetting />
    </StatusProvider>,
  );
  const header = within(screen.getByText('顶栏管理').closest('.semi-card'));
  const sidebar = within(
    screen.getByText('侧边栏管理（全局控制）').closest('.semi-card'),
  );
  const home = header.getByRole('switch', { name: '首页' });
  await waitFor(() => expect(home).not.toBeChecked());
  await interaction.click(home);
  await interaction.click(
    sidebar.getByRole('switch', { name: '需要登录访问' }),
  );
  const headerSave = header.getByRole('button', { name: '保存设置' });
  const sidebarSave = sidebar.getByRole('button', { name: '保存设置' });
  await interaction.click(sidebarSave);
  await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
  expect(headerSave).toBeDisabled();
  expect(header.getByRole('button', { name: '重置为默认' })).toBeDisabled();
  expect(sidebar.getByRole('button', { name: '重置为默认' })).toBeDisabled();
  await interaction.click(headerSave);
  expect(API.put).toHaveBeenCalledOnce();
  await act(async () => releaseSidebar());
  await waitFor(() => expect(API.get).toHaveBeenCalledTimes(2));
  expect(headerSave).toBeDisabled();
  expect(sidebarSave).toBeDisabled();
  await interaction.click(headerSave);
  expect(API.put).toHaveBeenCalledTimes(2);
  await act(async () => releaseRefresh());
  await waitFor(() => expect(headerSave).toBeEnabled());
  expect(home).toBeChecked();
  expect(JSON.parse(persisted.HeaderNavModules)).toEqual({
    home: false,
    pricing: { enabled: true, requireAuth: true },
  });
  await interaction.click(headerSave);
  await waitFor(() => expect(API.put).toHaveBeenCalledTimes(3));
  expect(JSON.parse(persisted.HeaderNavModules)).toMatchObject({
    home: true,
    pricing: { enabled: true, requireAuth: true },
  });
});
