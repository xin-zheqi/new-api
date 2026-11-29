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
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, test, vi } from 'vitest';
import { getUsersColumns } from '../UsersColumnDefs';

const account = {
  id: 27,
  username: 'research-office',
  status: 1,
  DeletedAt: null,
};

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderActions(role = 100, record = account) {
  localStorage.setItem('user', JSON.stringify({ id: 1, role }));
  const handlers = {
    t: (key) => key,
    setEditingUser: vi.fn(),
    setShowEditUser: vi.fn(),
    showPromoteModal: vi.fn(),
    showDemoteModal: vi.fn(),
    showEnableDisableModal: vi.fn(),
    showDeleteModal: vi.fn(),
    showResetPasskeyModal: vi.fn(),
    showResetTwoFAModal: vi.fn(),
    showUserSubscriptionsModal: vi.fn(),
  };
  const column = getUsersColumns(handlers).find(
    (item) => item.dataIndex === 'operate',
  );
  render(column.render(null, record));
  return handlers;
}

test('edit and disable actions keep the selected account and confirmation flow', async () => {
  const user = userEvent.setup();
  const handlers = renderActions();

  await user.click(screen.getByRole('button', { name: '编辑' }));
  expect(handlers.setEditingUser).toHaveBeenCalledWith(account);
  expect(handlers.setShowEditUser).toHaveBeenCalledWith(true);
  await user.click(screen.getByRole('button', { name: '禁用' }));
  expect(handlers.showEnableDisableModal).toHaveBeenCalledWith(
    account,
    'disable',
  );
});

test('promote is available in the secondary menu and retains its confirmation dialog', async () => {
  const user = userEvent.setup();
  const handlers = renderActions();

  expect(
    screen.queryByRole('button', { name: '提升' }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '操作' }));
  await user.click(await screen.findByText('提升'));

  expect(handlers.showPromoteModal).toHaveBeenCalledWith(account);
});

test('a root administrator can still open subscription management from the menu', async () => {
  const user = userEvent.setup();
  const handlers = renderActions();

  await user.click(screen.getByRole('button', { name: '操作' }));
  await user.click(await screen.findByText('订阅管理'));

  expect(handlers.showUserSubscriptionsModal).toHaveBeenCalledWith(account);
});

test('subscription management stays hidden for a non-root administrator', async () => {
  const user = userEvent.setup();
  renderActions(10);

  await user.click(screen.getByRole('button', { name: '操作' }));
  expect(await screen.findByText('重置 2FA')).toBeVisible();
  expect(screen.queryByText('订阅管理')).not.toBeInTheDocument();
});

test('a deleted account does not expose administrative actions', () => {
  renderActions(100, { ...account, DeletedAt: '2026-11-29T00:00:00Z' });

  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
