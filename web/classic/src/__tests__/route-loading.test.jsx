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
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import App from '../App';
import { StatusContext } from '../context/Status';

const loaded = vi.hoisted(() => ({ channel: vi.fn(), login: vi.fn() }));

vi.mock('../helpers', () => import('../helpers/auth'));
vi.mock('../components/layout/SetupCheck', () => ({
  default: ({ children }) => children,
}));
vi.mock('../components/common/ui/Loading', () => ({
  default: () => <div role='status'>Loading route</div>,
}));
vi.mock('../pages/Forbidden', () => ({
  default: () => <h1>Access denied</h1>,
}));
vi.mock('../pages/NotFound', () => ({
  default: () => <h1>Page not found</h1>,
}));
vi.mock('../pages/Channel', () => {
  loaded.channel();
  return { default: () => <h1>Channel management</h1> };
});
vi.mock('../components/auth/LoginForm', () => {
  loaded.login();
  return { default: () => <h1>Sign in</h1> };
});

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function openChannel() {
  return render(
    <StatusContext.Provider value={[{ status: { setup: true } }, vi.fn()]}>
      <MemoryRouter initialEntries={['/console/channel']}>
        <App />
      </MemoryRouter>
    </StatusContext.Provider>,
  );
}

test('channel code loads only after the existing login and administrator checks allow it', async () => {
  openChannel();
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(loaded.login).toHaveBeenCalledOnce();
  expect(loaded.channel).not.toHaveBeenCalled();

  cleanup();
  localStorage.setItem('user', JSON.stringify({ id: 1, role: 1 }));
  openChannel();
  expect(
    await screen.findByRole('heading', { name: 'Access denied' }),
  ).toBeVisible();
  expect(loaded.channel).not.toHaveBeenCalled();

  cleanup();
  localStorage.setItem('user', JSON.stringify({ id: 2, role: 10 }));
  openChannel();
  expect(
    await screen.findByRole('heading', { name: 'Channel management' }),
  ).toBeVisible();
  expect(loaded.channel).toHaveBeenCalledOnce();
});
