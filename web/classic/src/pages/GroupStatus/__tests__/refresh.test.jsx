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
  screen,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../helpers/api';
import GroupStatus from '../index';

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);

let refreshAutomatically;
beforeEach(() => {
  vi.spyOn(globalThis, 'setInterval').mockImplementation((callback) => {
    refreshAutomatically = callback;
    return 1;
  });
  vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('a slow initial query blocks manual refresh and prevents overlapping timer queries', async () => {
  let finishQuery;
  vi.spyOn(API, 'get').mockImplementation(
    () => new Promise((resolve) => (finishQuery = resolve)),
  );
  render(<GroupStatus />);
  const refresh = screen.getByRole('button', { name: /刷新$/ });
  expect(refresh).toBeDisabled();
  fireEvent.click(refresh);
  await act(async () => {
    refreshAutomatically();
  });
  expect(API.get).toHaveBeenCalledTimes(1);
  await act(async () => {
    finishQuery({ data: { success: true, data: { groups: [] } } });
  });
  expect(refresh).toBeEnabled();
  fireEvent.click(refresh);
  expect(API.get).toHaveBeenCalledTimes(2);
  expect(refresh).toBeDisabled();
  await act(async () => {
    finishQuery({ data: { success: true, data: { groups: [] } } });
  });
  expect(refresh).toBeEnabled();
});

test('a failed refresh releases the query guard and preserves the displayed group', async () => {
  let finishQuery;
  vi.spyOn(API, 'get').mockImplementation(
    () => new Promise((resolve) => (finishQuery = resolve)),
  );
  render(<GroupStatus />);
  await act(async () => {
    finishQuery({
      data: {
        success: true,
        data: {
          groups: [{ group: 'Research', current_rate: 100, buckets: [] }],
        },
      },
    });
  });
  const refresh = screen.getByRole('button', { name: /刷新$/ });
  fireEvent.click(refresh);
  await act(async () => {
    finishQuery({ data: { success: false, message: 'Query unavailable' } });
  });
  expect(screen.getByRole('heading', { name: 'Research' })).toBeVisible();
  expect(refresh).toBeEnabled();
  await act(async () => {
    refreshAutomatically();
  });
  expect(API.get).toHaveBeenCalledTimes(3);
  await act(async () => {
    finishQuery({ data: { success: true, data: { groups: [] } } });
  });
  expect(
    screen.queryByRole('heading', { name: 'Research' }),
  ).not.toBeInTheDocument();
  expect(refresh).toBeEnabled();
});
