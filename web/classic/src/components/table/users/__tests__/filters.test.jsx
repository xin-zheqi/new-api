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
import { afterEach, expect, test, vi } from 'vitest';
import UsersFilters from '../UsersFilters';
import UsersActions from '../UsersActions';

afterEach(cleanup);

function renderFilters() {
  let formApi;
  const searchUsers = vi.fn();
  const loadUsers = vi.fn();
  render(
    <UsersFilters
      formInitValues={{ searchKeyword: '', searchGroup: '' }}
      setFormApi={(api) => {
        formApi = api;
      }}
      searchUsers={searchUsers}
      loadUsers={loadUsers}
      pageSize={20}
      groupOptions={[
        { label: 'default', value: 'default' },
        { label: 'research', value: 'research' },
      ]}
      loading={false}
      searching={false}
      t={(key) => key}
    />,
  );
  return { searchUsers, loadUsers, getValues: () => formApi.getValues() };
}

test('typing a user search and submitting starts from the first result page', async () => {
  const user = userEvent.setup();
  const { searchUsers, getValues } = renderFilters();

  await user.type(screen.getByRole('textbox', { name: '用户名' }), 'research');
  await user.click(screen.getByRole('button', { name: '查询' }));

  expect(searchUsers).toHaveBeenCalledWith(1, 20);
  expect(getValues().searchKeyword).toBe('research');
});

test('selecting a group applies that group and searches the first page', async () => {
  const user = userEvent.setup();
  const { searchUsers, getValues } = renderFilters();

  await user.click(screen.getByRole('combobox', { name: '分组' }));
  await user.click(await screen.findByText('research'));

  await waitFor(() => expect(searchUsers).toHaveBeenCalledWith(1, 20));
  expect(getValues().searchGroup).toBe('research');
});

test('reset clears the entered filters and reloads the first result page', async () => {
  const user = userEvent.setup();
  const { loadUsers, getValues } = renderFilters();
  await user.type(screen.getByRole('textbox', { name: '用户名' }), 'research');

  await user.click(screen.getByRole('button', { name: '重置' }));

  await waitFor(() => expect(loadUsers).toHaveBeenCalledWith(1, 20));
  expect(getValues()).toMatchObject({ searchKeyword: '', searchGroup: '' });
  expect(screen.getByRole('textbox', { name: '用户名' })).toHaveValue('');
});

test('add user action remains keyboard accessible and opens the existing editor', async () => {
  const user = userEvent.setup();
  const setShowAddUser = vi.fn();
  render(<UsersActions setShowAddUser={setShowAddUser} t={(key) => key} />);

  await user.tab();
  expect(screen.getByRole('button', { name: '添加用户' })).toHaveFocus();
  await user.keyboard('{Enter}');

  expect(setShowAddUser).toHaveBeenCalledWith(true);
});
