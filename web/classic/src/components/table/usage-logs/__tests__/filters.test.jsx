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
import LogsFilters from '../UsageLogsFilters';

afterEach(cleanup);

const props = () => ({
  formInitValues: { logType: '0', token_name: '', model_name: '' },
  setFormApi: vi.fn(),
  refresh: vi.fn(),
  setShowColumnSelector: vi.fn(),
  setLogType: vi.fn(),
  loading: false,
  isAdminUser: false,
  t: (key) => key,
  exportLogs: vi.fn(),
  exportingLogs: false,
  canExportLogs: true,
});

test('additional filters start collapsed and keep their values when folded', async () => {
  const values = props();
  render(<LogsFilters {...values} />);
  const input = screen.getByPlaceholderText('令牌名称');
  const toggle = screen.getByRole('button', { name: 'More filters' });
  expect(input).not.toBeVisible();
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(toggle);
  await userEvent.type(input, '研究 & 教学');
  expect(input).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: /收起/ }));
  expect(input).not.toBeVisible();
  expect(
    screen.getByRole('button', { name: /More filters/ }),
  ).toHaveTextContent('1');
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ token_name: '研究 & 教学' }),
      expect.anything(),
    ),
  );
});

test('a user can submit token and model filters without administrator-only fields', async () => {
  const values = props();
  render(<LogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  expect(screen.queryByPlaceholderText('渠道 ID')).not.toBeInTheDocument();
  expect(screen.queryByPlaceholderText('用户名称')).not.toBeInTheDocument();
  await userEvent.type(screen.getByPlaceholderText('令牌名称'), '研究项目');
  await userEvent.type(screen.getByPlaceholderText('模型名称'), 'gpt-4.1');
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({
        token_name: '研究项目',
        model_name: 'gpt-4.1',
      }),
      expect.anything(),
    ),
  );
});

test('an administrator can query by channel and username', async () => {
  const values = props();
  render(<LogsFilters {...values} isAdminUser />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  await userEvent.type(screen.getByPlaceholderText('渠道 ID'), '28');
  await userEvent.type(
    screen.getByPlaceholderText('用户名称'),
    'research-office',
  );
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ channel: '28', username: 'research-office' }),
      expect.anything(),
    ),
  );
});

test('reset restores filter defaults before refreshing the results', async () => {
  const values = props();
  const { rerender } = render(<LogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  const formApi = values.setFormApi.mock.calls.at(-1)[0];
  rerender(<LogsFilters {...values} formApi={formApi} />);
  await userEvent.type(screen.getByPlaceholderText('令牌名称'), '旧条件');
  await userEvent.click(screen.getByRole('button', { name: '重置' }));
  await waitFor(() => expect(values.refresh).toHaveBeenCalledTimes(1));
  expect(screen.getByPlaceholderText('令牌名称')).toHaveValue('');
  expect(values.setLogType).toHaveBeenCalledWith(0);
  expect(formApi.getValues()).toMatchObject({ token_name: '', logType: '0' });
});

test('column settings opens without submitting the query', async () => {
  const values = props();
  render(<LogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: '列设置' }));
  expect(values.setShowColumnSelector).toHaveBeenCalledWith(true);
  expect(values.refresh).not.toHaveBeenCalled();
});
