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
import TaskLogsFilters from '../TaskLogsFilters';

afterEach(cleanup);

const props = () => ({
  formInitValues: { task_id: '' },
  setFormApi: vi.fn(),
  refresh: vi.fn(),
  setShowColumnSelector: vi.fn(),
  loading: false,
  isAdminUser: false,
  t: (key) => key,
});

test('additional task fields start collapsed and survive folding', async () => {
  const values = props();
  render(<TaskLogsFilters {...values} isAdminUser />);
  const task = screen.getByPlaceholderText('任务 ID');
  expect(task).not.toBeVisible();
  expect(screen.getByPlaceholderText('渠道 ID')).not.toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  await userEvent.type(task, 'task-research');
  await userEvent.type(screen.getByPlaceholderText('渠道 ID'), '42');
  await userEvent.click(screen.getByRole('button', { name: /收起/ }));
  expect(task).not.toBeVisible();
  expect(
    screen.getByRole('button', { name: /More filters/ }),
  ).toHaveTextContent('2');
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: 'task-research', channel_id: '42' }),
      expect.anything(),
    ),
  );
});

test('a user can search by task ID without accessing the channel filter', async () => {
  const values = props();
  render(<TaskLogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  expect(screen.queryByPlaceholderText('渠道 ID')).not.toBeInTheDocument();
  await userEvent.type(
    screen.getByPlaceholderText('任务 ID'),
    'task-research-01',
  );
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: 'task-research-01' }),
      expect.anything(),
    ),
  );
});

test('an administrator can include the channel filter in a task query', async () => {
  const values = props();
  render(<TaskLogsFilters {...values} isAdminUser />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  await userEvent.type(screen.getByPlaceholderText('渠道 ID'), '28');
  await userEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(values.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ channel_id: '28' }),
      expect.anything(),
    ),
  );
});

test('reset clears the task ID and refreshes after the form resets', async () => {
  const values = props();
  const { rerender } = render(<TaskLogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
  const formApi = values.setFormApi.mock.calls.at(-1)[0];
  rerender(<TaskLogsFilters {...values} formApi={formApi} />);
  await userEvent.type(screen.getByPlaceholderText('任务 ID'), 'old-task');
  await userEvent.click(screen.getByRole('button', { name: '重置' }));
  await waitFor(() => expect(values.refresh).toHaveBeenCalledTimes(1));
  expect(screen.getByPlaceholderText('任务 ID')).toHaveValue('');
  expect(formApi.getValues()).toMatchObject({ task_id: '' });
});

test('column settings opens without submitting a task search', async () => {
  const values = props();
  render(<TaskLogsFilters {...values} />);
  await userEvent.click(screen.getByRole('button', { name: '列设置' }));
  expect(values.setShowColumnSelector).toHaveBeenCalledWith(true);
  expect(values.refresh).not.toHaveBeenCalled();
});
