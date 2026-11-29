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
import { afterEach, expect, test, vi } from 'vitest';
import UserInfoHeader from '../UserInfoHeader';

vi.mock('../../../../../helpers', () => ({
  isRoot: () => false,
  isAdmin: () => false,
  renderQuota: (quota) => `$${quota}`,
}));

afterEach(cleanup);

test('account summary keeps each value once across responsive layouts', () => {
  render(
    <UserInfoHeader
      t={(key) => key}
      userState={{
        user: {
          id: 7,
          username: 'research-user',
          quota: 1374.5,
          used_quota: 498.75,
          request_count: 283456,
          group: 'university',
        },
      }}
    />,
  );

  expect(
    screen.getByRole('heading', { name: 'research-user' }),
  ).toBeInTheDocument();
  expect(screen.getByText('ID: 7')).toBeInTheDocument();
  for (const label of ['当前余额', '历史消耗', '请求次数', '用户分组']) {
    expect(screen.getAllByText(label)).toHaveLength(1);
  }
  for (const value of ['$1374.5', '$498.75', '283456', 'university']) {
    expect(screen.getAllByText(value)).toHaveLength(1);
  }
});

test('account summary remains readable while user information is loading', () => {
  render(<UserInfoHeader t={(key) => key} userState={{ user: null }} />);

  expect(screen.getByRole('heading', { name: '—' })).toBeInTheDocument();
  expect(screen.getByText('ID: —')).toBeInTheDocument();
  expect(screen.getByText('普通用户')).toBeInTheDocument();
  expect(screen.getByText('默认')).toBeInTheDocument();
  expect(screen.getAllByText('$0')).toHaveLength(2);
});
