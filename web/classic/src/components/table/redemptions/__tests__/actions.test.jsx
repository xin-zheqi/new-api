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
import RedemptionsActions from '../RedemptionsActions';

afterEach(cleanup);

const createProps = (selectedKeys = []) => ({
  selectedKeys,
  setEditingRedemption: vi.fn(),
  setShowEdit: vi.fn(),
  batchCopyRedemptions: vi.fn(),
  batchDeleteRedemptions: vi.fn(),
  t: (key, values) =>
    key === '{{count}} selected' ? `${values.count} selected` : key,
});

test('redemption cleanup stays available while row-specific copy stays contextual', () => {
  const props = createProps();
  render(<RedemptionsActions {...props} />);

  expect(screen.getByRole('button', { name: '添加兑换码' })).toBeVisible();
  expect(screen.getByRole('button', { name: '清除失效兑换码' })).toBeVisible();
  expect(
    screen.queryByRole('button', { name: '复制所选兑换码到剪贴板' }),
  ).not.toBeInTheDocument();
});

test('selecting codes exposes their count and invokes the original copy action', async () => {
  const props = createProps([{ id: 3 }, { id: 4 }]);
  render(<RedemptionsActions {...props} />);

  expect(screen.getByText('2 selected')).toBeVisible();
  await userEvent.click(
    screen.getByRole('button', { name: '复制所选兑换码到剪贴板' }),
  );
  expect(props.batchCopyRedemptions).toHaveBeenCalledOnce();
});

test('adding a redemption opens the original creation form', async () => {
  const props = createProps();
  render(<RedemptionsActions {...props} />);

  await userEvent.click(screen.getByRole('button', { name: '添加兑换码' }));
  expect(props.setEditingRedemption).toHaveBeenCalledWith({ id: undefined });
  expect(props.setShowEdit).toHaveBeenCalledWith(true);
});
