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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { API } from '../../../helpers/api';
import UpstreamRisk from '../index';

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);

beforeEach(() => {
  // jsdom does not implement the text measurement used by Semi's presets.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => {
    const range = createRange();
    range.getBoundingClientRect = () => ({ width: 0 });
    return range;
  });
  vi.spyOn(API, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [], total: 0, recording_enabled: false },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('all filters remain accessible as compact controls without separate visible labels', async () => {
  render(<UpstreamRisk />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(),
  );

  for (const label of [
    'Username',
    'Token Name',
    'Channel ID',
    'Model',
    'Request ID',
    'IP',
  ]) {
    const input = screen.getByLabelText(label);
    expect(input).toHaveClass('semi-input-small');
    expect(input).toHaveAttribute('placeholder', label);
    expect(input.closest('label')).toBeNull();
  }

  const grid = screen.getByLabelText('Username').parentElement.parentElement;
  expect(grid).toHaveClass('grid-cols-1', 'md:grid-cols-2', 'lg:grid-cols-4');
  expect(screen.getByPlaceholderText('开始时间')).toHaveAttribute(
    'type',
    'text',
  );
  expect(screen.getByPlaceholderText('结束时间')).toHaveAttribute(
    'type',
    'text',
  );
  expect(screen.getByRole('combobox')).toHaveClass(
    'semi-datepicker-range-input-small',
  );
  for (const label of ['User ID', 'Token ID', '节点名称']) {
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  }
  expect(screen.getByLabelText('Channel ID')).toHaveAttribute(
    'inputmode',
    'numeric',
  );
});

test('date range offers the request-log presets and applies exact bounds only after search', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 23, 12, 30));
  const user = userEvent.setup();
  render(<UpstreamRisk />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(),
  );
  API.get.mockClear();
  const today = new Date();
  const expectedStart = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  );
  const expectedEnd = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
    23,
    59,
    59,
    999,
  );

  await user.click(screen.getByPlaceholderText('开始时间'));
  for (const preset of ['今天', '近 7 天', '本周', '近 30 天', '本月']) {
    expect(screen.getByText(preset)).toBeVisible();
  }
  await user.click(screen.getByText('今天'));
  expect(API.get).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(API.get).toHaveBeenCalledTimes(1));
  const query = new URL(API.get.mock.calls[0][0], 'http://localhost')
    .searchParams;
  expect(query.get('start_timestamp')).toBe(
    String(Math.floor(expectedStart.getTime() / 1000)),
  );
  expect(query.get('end_timestamp')).toBe(
    String(Math.floor(expectedEnd.getTime() / 1000)),
  );
});

test('editing compact fields queries only after search and keeps the exact filter values', async () => {
  const user = userEvent.setup();
  render(<UpstreamRisk />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(),
  );
  API.get.mockClear();
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: ' alice ' },
  });
  fireEvent.change(screen.getByLabelText('Token Name'), {
    target: { value: ' teaching ' },
  });
  fireEvent.change(screen.getByLabelText('Channel ID'), {
    target: { value: '12' },
  });
  fireEvent.change(screen.getByLabelText('Model'), {
    target: { value: ' model-a ' },
  });
  fireEvent.change(screen.getByLabelText('IP'), {
    target: { value: '192.0.2.42' },
  });
  expect(API.get).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(API.get).toHaveBeenCalledTimes(1));
  const query = new URL(API.get.mock.calls[0][0], 'http://localhost')
    .searchParams;
  expect(Object.fromEntries(query)).toMatchObject({
    username: 'alice',
    token_name: 'teaching',
    channel_id: '12',
    model_name: 'model-a',
    client_ip: '192.0.2.42',
    page: '1',
    page_size: '20',
  });
  for (const key of ['user_id', 'token_id', 'node_name']) {
    expect(query.has(key)).toBe(false);
  }
});

test('records show user and token names without internal identity or node details', async () => {
  API.get.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        recording_enabled: true,
        total: 1,
        items: [
          {
            id: 1,
            created_at: 1795392000,
            username: 'alice',
            user_id: 42101,
            token_name: 'teaching',
            token_id: 12101,
            node_name: 'private-node-a',
            channel_name: 'upstream-a',
            channel_id: 3,
            model_name: 'model-a',
            endpoint: '/v1/responses',
            status_code: 503,
            capture_complete: true,
            error_code: 'cyber_policy',
            request_id: 'risk-request-a',
            client_ip: '192.0.2.42',
          },
        ],
      },
    },
  });
  render(<UpstreamRisk />);

  expect(await screen.findByText('alice')).toBeVisible();
  expect(screen.getByText('teaching')).toBeVisible();
  for (const detail of ['#42101', '#12101', 'private-node-a']) {
    expect(screen.queryByText(detail)).not.toBeInTheDocument();
  }
});

test('clearing the date range removes both bounds from the next search', async () => {
  const user = userEvent.setup();
  render(<UpstreamRisk />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(),
  );
  API.get.mockClear();

  await user.click(
    screen.getByRole('button', { name: 'Clear range input value' }),
  );
  expect(screen.getByPlaceholderText('开始时间')).toHaveValue('');
  expect(screen.getByPlaceholderText('结束时间')).toHaveValue('');
  expect(API.get).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => expect(API.get).toHaveBeenCalledTimes(1));
  const query = new URL(API.get.mock.calls[0][0], 'http://localhost')
    .searchParams;
  expect(Object.fromEntries(query)).toEqual({ page: '1', page_size: '20' });
});

test('reset clears compact controls including the initial date and submits an unrestricted query', async () => {
  const user = userEvent.setup();
  render(<UpstreamRisk />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled(),
  );
  expect(screen.getByPlaceholderText('开始时间')).not.toHaveValue('');
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'alice' },
  });
  API.get.mockClear();
  await user.click(screen.getByRole('button', { name: '重置' }));
  await waitFor(() => expect(API.get).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText('Username')).toHaveValue('');
  expect(screen.getByPlaceholderText('开始时间')).toHaveValue('');
  expect(screen.getByPlaceholderText('结束时间')).toHaveValue('');
  const query = new URL(API.get.mock.calls[0][0], 'http://localhost')
    .searchParams;
  expect(Object.fromEntries(query)).toEqual({ page: '1', page_size: '20' });
});
