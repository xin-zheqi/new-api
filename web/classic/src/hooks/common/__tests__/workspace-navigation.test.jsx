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
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { API } from '../../../helpers/api';
import { StatusContext } from '../../../context/Status';
import {
  useWorkspaceNavigation,
  WorkspaceNavigationProvider,
} from '../useWorkspaceNavigation';
import { useSidebar } from '../useSidebar';

vi.mock('../../../helpers/api', () => ({ API: { get: vi.fn() } }));
vi.mock('../../../helpers', async () => ({
  API: (await import('../../../helpers/api')).API,
}));

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(API, 'get').mockResolvedValue({
    data: { success: true, data: {} },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const enabledFeatures = {
  enable_data_export: true,
  enable_drawing: true,
  enable_task: true,
  lottery_enabled: true,
  content_audit_enabled: true,
  invoice_enabled: true,
};

function navigationFor(status = enabledFeatures) {
  return renderHook(useWorkspaceNavigation, {
    wrapper: ({ children }) => (
      <StatusContext.Provider value={[{ status }, () => {}]}>
        <WorkspaceNavigationProvider>{children}</WorkspaceNavigationProvider>
      </StatusContext.Provider>
    ),
  });
}

function NavigationSnapshot({ name }) {
  const navigation = useWorkspaceNavigation();
  return (
    <section aria-label={name}>
      {navigation.loading ? 'Loading' : 'Ready'}
      {navigation.sections.flatMap((section) =>
        section.items.map((item) => (
          <span key={item.itemKey}>{item.itemKey}</span>
        )),
      )}
      <button onClick={navigation.refreshUserConfig}>Refresh navigation</button>
    </section>
  );
}

function PersonalSettingsRefresh() {
  const sidebar = useSidebar();
  return (
    <button onClick={sidebar.refreshUserConfig}>
      Save sidebar preferences
    </button>
  );
}

function SharedNavigationFixture({
  showWorkspace = true,
  showSettings = false,
}) {
  return (
    <StatusContext.Provider value={[{ status: enabledFeatures }, () => {}]}>
      <WorkspaceNavigationProvider>
        <NavigationSnapshot name='Sidebar' />
        {showWorkspace && <NavigationSnapshot name='Workspace' />}
        {showSettings && <PersonalSettingsRefresh />}
      </WorkspaceNavigationProvider>
    </StatusContext.Provider>
  );
}

function NavigationRoutes() {
  const location = useLocation();
  const isConsoleRoute = location.pathname.startsWith('/console');
  return (
    <StatusContext.Provider value={[{ status: enabledFeatures }, () => {}]}>
      <Link to='/'>Public home</Link>
      <Link to='/console'>Workbench</Link>
      <Link to='/console/token'>Token management</Link>
      <WorkspaceNavigationProvider enabled={isConsoleRoute}>
        {isConsoleRoute && <NavigationSnapshot name='Sidebar' />}
        <Routes>
          <Route path='/' element={<p>Public content</p>} />
          <Route
            path='/console'
            element={<NavigationSnapshot name='Workspace' />}
          />
          <Route path='/console/token' element={<p>Token content</p>} />
        </Routes>
      </WorkspaceNavigationProvider>
    </StatusContext.Provider>
  );
}

test('sidebar and workbench consumers share one preferences request', async () => {
  render(<SharedNavigationFixture />);
  await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledExactlyOnceWith('/api/user/self');
});

test('workbench waits for current site visibility even when user preferences arrive first', async () => {
  let status;
  const { result, rerender } = renderHook(useWorkspaceNavigation, {
    wrapper: ({ children }) => (
      <StatusContext.Provider value={[{ status }, () => {}]}>
        <WorkspaceNavigationProvider>{children}</WorkspaceNavigationProvider>
      </StatusContext.Provider>
    ),
  });
  await act(async () => {});
  expect(result.current.loading).toBe(true);

  status = {
    ...enabledFeatures,
    SidebarModulesAdmin: JSON.stringify({
      console: { log: false, token: false },
    }),
  };
  rerender();
  await waitFor(() => expect(result.current.loading).toBe(false));
  const items = result.current.sections.flatMap((section) => section.items);
  expect(items.some((item) => ['log', 'token'].includes(item.itemKey))).toBe(
    false,
  );
});

test('mounting the workbench after sidebar preferences finish does not fetch the same preferences again', async () => {
  const view = render(<SharedNavigationFixture showWorkspace={false} />);
  await screen.findByText('Ready');
  expect(API.get).toHaveBeenCalledOnce();
  view.rerender(<SharedNavigationFixture />);
  await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledOnce();
});

test('public routes do not load sidebar preferences and console navigation reuses them', async () => {
  render(
    <MemoryRouter>
      <NavigationRoutes />
    </MemoryRouter>,
  );
  expect(screen.getByText('Public content')).toBeInTheDocument();
  expect(API.get).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('link', { name: 'Workbench' }));
  await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('link', { name: 'Token management' }));
  expect(await screen.findByText('Token content')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Workbench' }));
  await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole('link', { name: 'Public home' }));
  expect(screen.getByText('Public content')).toBeInTheDocument();
  expect(API.get).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('link', { name: 'Workbench' }));
  await waitFor(() => expect(screen.getAllByText('Ready')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledTimes(2);
});

test('refreshing shared preferences updates both consumers with one request', async () => {
  render(<SharedNavigationFixture />);
  await waitFor(() => expect(screen.getAllByText('log')).toHaveLength(2));
  API.get.mockResolvedValue({
    data: {
      success: true,
      data: { sidebar_modules: { console: { log: false } } },
    },
  });
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Workspace' })).getByRole(
      'button',
    ),
  );
  await waitFor(() => expect(screen.queryAllByText('log')).toHaveLength(0));
  expect(screen.getAllByText('detail')).toHaveLength(2);
  expect(API.get).toHaveBeenCalledTimes(2);
});

test('existing personal-settings refresh events update the shared navigation', async () => {
  render(<SharedNavigationFixture showSettings />);
  await waitFor(() => expect(screen.getAllByText('log')).toHaveLength(2));
  expect(API.get).toHaveBeenCalledTimes(2);
  API.get.mockResolvedValue({
    data: {
      success: true,
      data: { sidebar_modules: { console: { log: false } } },
    },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Save sidebar preferences' }),
  );
  await waitFor(() => expect(screen.queryAllByText('log')).toHaveLength(0));
  expect(screen.getAllByText('detail')).toHaveLength(2);
  expect(API.get).toHaveBeenCalledTimes(4);
});

test('the service directory has real destinations and keeps the dashboard separate from the workbench', async () => {
  const { result } = navigationFor();
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sections.map((section) => section.key)).toEqual([
    'access',
    'usage',
    'billing',
    'support',
  ]);
  const items = result.current.sections.flatMap((section) => section.items);
  expect(items.find((item) => item.itemKey === 'detail')).toMatchObject({
    to: '/console/dashboard',
  });
  expect(items.find((item) => item.itemKey === 'token')).toMatchObject({
    to: '/console/token',
  });
  expect(items.every((item) => typeof item.to === 'string')).toBe(true);
  expect(items.some((item) => item.to === '/console')).toBe(false);
  expect(items.some((item) => item.itemKey === 'chat')).toBe(false);
});

test.each([1, 100])(
  'role %s uses the same configured user services without administrator links',
  async (role) => {
    localStorage.setItem('user', JSON.stringify({ id: 1, role }));
    API.get.mockResolvedValue({
      data: {
        success: true,
        data: {
          sidebar_modules: {
            console: { log: false },
            personal: { invoice: false },
          },
        },
      },
    });
    const { result } = navigationFor({
      ...enabledFeatures,
      HeaderNavModules: JSON.stringify({ pricing: { enabled: false } }),
      SidebarModulesAdmin: JSON.stringify({ console: { token: false } }),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(
      result.current.sections.flatMap((section) =>
        section.items.map((item) => item.itemKey),
      ),
    ).toEqual([
      'playground',
      'detail',
      'midjourney',
      'task',
      'topup',
      'lottery',
      'ticket',
      'personal',
    ]);
  },
);

test('disabled feature flags hide optional services without hiding the dashboard', async () => {
  for (const key of ['enable_data_export', 'enable_drawing', 'enable_task']) {
    localStorage.setItem(key, 'true');
  }
  const { result } = navigationFor({
    enable_data_export: false,
    enable_drawing: false,
    enable_task: false,
    lottery_enabled: false,
    content_audit_enabled: false,
    HeaderNavModules: JSON.stringify({ pricing: false }),
    SidebarModulesAdmin: JSON.stringify({
      chat: { enabled: false },
      console: { token: false, log: false },
      personal: { ticket: false, personal: false },
    }),
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sections.map((section) => section.key)).toEqual([
    'usage',
    'billing',
  ]);
  expect(result.current.sections[0].items.map((item) => item.itemKey)).toEqual([
    'detail',
  ]);
  expect(result.current.sections[1].items.map((item) => item.itemKey)).toEqual([
    'topup',
    'invoice',
  ]);
});

test.each([{ detail: false }, { enabled: false }])(
  'explicit administrator visibility %j still hides the dashboard',
  async (consoleConfig) => {
    const { result } = navigationFor({
      ...enabledFeatures,
      SidebarModulesAdmin: JSON.stringify({ console: consoleConfig }),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const items = result.current.sections.flatMap((section) => section.items);
    expect(items.some((item) => item.itemKey === 'detail')).toBe(false);
  },
);

test.each([true, false, undefined])(
  'invoice feature flag %s controls the shared user service entry',
  async (invoiceEnabled) => {
    const { result } = navigationFor({
      ...enabledFeatures,
      invoice_enabled: invoiceEnabled,
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const items = result.current.sections.flatMap((section) => section.items);
    expect(items.some((item) => item.itemKey === 'invoice')).toBe(
      invoiceEnabled !== false,
    );
    expect(items.some((item) => item.itemKey === 'topup')).toBe(true);
    expect(items.some((item) => item.itemKey === 'ticket')).toBe(true);
  },
);

test('browser chat entries keep their original index while native-only and empty entries are omitted', async () => {
  const { result } = navigationFor({
    ...enabledFeatures,
    chats: [
      { 'Native app': 'deepchat://connect' },
      { 'Research chat': 'https://chat.example.invalid' },
      {},
      { 'Native switch': 'ccswitch://connect' },
      { 'Teaching chat': 'https://teaching.example.invalid' },
    ],
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  const chat = result.current.sections[0].items.find(
    (item) => item.itemKey === 'chat',
  );
  expect(chat.items).toEqual([
    { text: 'Research chat', itemKey: 'chat1', to: '/console/chat/1' },
    { text: 'Teaching chat', itemKey: 'chat4', to: '/console/chat/4' },
  ]);
});

test('failed preference loading falls back to administrator visibility and malformed chats add no empty entry', async () => {
  API.get.mockRejectedValue(new Error('User preferences unavailable'));
  localStorage.setItem('chats', '{broken');
  const { result } = navigationFor({
    ...enabledFeatures,
    SidebarModulesAdmin: JSON.stringify({ console: { enabled: false } }),
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.sections.map((section) => section.key)).toEqual([
    'access',
    'billing',
    'support',
  ]);
  expect(result.current.sections[0].items.map((item) => item.itemKey)).toEqual([
    'pricing',
    'playground',
  ]);
});
