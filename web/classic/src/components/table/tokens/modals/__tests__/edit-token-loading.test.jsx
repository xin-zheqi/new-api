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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { API } from '../../../../../helpers/api';
import { StatusContext } from '../../../../../context/Status';
import EditTokenModal from '../EditTokenModal';

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

const tokenResponse = (id, name) => ({
  data: {
    success: true,
    data: {
      id,
      name,
      expired_time: -1,
      model_limits: '',
      group: '',
      unlimited_quota: true,
      remain_quota: 0,
    },
  },
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const EditorFixture = ({ id, visible = true }) => (
  <StatusContext.Provider value={[{ status: {} }, () => {}]}>
    <EditTokenModal
      editingToken={{ id }}
      visiable={visible}
      handleClose={() => {}}
      refresh={() => {}}
    />
  </StatusContext.Provider>
);

let tokenRequests;
beforeEach(() => {
  tokenRequests = [];
  vi.spyOn(API, 'get').mockImplementation((url) => {
    if (url === '/api/user/models') {
      return Promise.resolve({ data: { success: true, data: [] } });
    }
    if (url === '/api/user/self/groups') {
      return Promise.resolve({
        data: {
          success: true,
          data: { default: { desc: 'Default', ratio: 1 } },
        },
      });
    }
    const request = deferred();
    tokenRequests.push(request);
    return request.promise;
  });
  vi.spyOn(API, 'put').mockResolvedValue({
    data: { success: false, message: 'Save rejected by fixture' },
  });
  vi.spyOn(API, 'post').mockResolvedValue({
    data: { success: false, message: 'Save rejected by fixture' },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

test.each(['before', 'after'])(
  'after switching from token A to B, A finishing %s B cannot affect B or its saved values',
  async (order) => {
    const user = userEvent.setup();
    const view = render(<EditorFixture id={11} />);
    await waitFor(() =>
      expect(API.get).toHaveBeenCalledWith('/api/token/11', {
        skipErrorHandler: true,
      }),
    );
    view.rerender(<EditorFixture id={11} visible={false} />);
    view.rerender(<EditorFixture id={22} />);
    await waitFor(() =>
      expect(API.get).toHaveBeenCalledWith('/api/token/22', {
        skipErrorHandler: true,
      }),
    );

    if (order === 'before') {
      await act(async () =>
        tokenRequests[0].resolve(tokenResponse(11, 'Token A')),
      );
      expect(screen.getByRole('button', { name: /提交/ })).toBeDisabled();
    }
    await act(async () =>
      tokenRequests[1].resolve(tokenResponse(22, 'Token B')),
    );
    if (order === 'after') {
      await act(async () =>
        tokenRequests[0].resolve(tokenResponse(11, 'Token A')),
      );
    }
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue(
      'Token B',
    );
    await user.click(screen.getByRole('button', { name: /提交/ }));
    await waitFor(() => expect(API.put).toHaveBeenCalledOnce());
    expect(API.put).toHaveBeenCalledWith(
      '/api/token/',
      expect.objectContaining({ id: 22, name: 'Token B' }),
    );
  },
);

test('switching to a new token preserves the new draft when the previous edit finishes', async () => {
  const user = userEvent.setup();
  const view = render(<EditorFixture id={11} />);
  await waitFor(() =>
    expect(API.get).toHaveBeenCalledWith('/api/token/11', {
      skipErrorHandler: true,
    }),
  );
  view.rerender(<EditorFixture id={11} visible={false} />);
  view.rerender(<EditorFixture />);
  expect(screen.getByRole('button', { name: /提交/ })).toBeEnabled();
  await user.type(
    screen.getByRole('textbox', { name: '名称' }),
    'New token draft',
  );
  await act(async () =>
    tokenRequests[0].resolve(tokenResponse(11, 'Old token')),
  );
  expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue(
    'New token draft',
  );
  await user.click(screen.getByRole('button', { name: /提交/ }));
  await waitFor(() => expect(API.post).toHaveBeenCalledOnce());
  expect(API.post).toHaveBeenCalledWith(
    '/api/token/',
    expect.objectContaining({ name: 'New token draft' }),
  );
  expect(API.put).not.toHaveBeenCalled();
});

test('closing and reopening the same token ignores the earlier session response', async () => {
  const view = render(<EditorFixture id={11} />);
  await waitFor(() =>
    expect(API.get).toHaveBeenCalledWith('/api/token/11', {
      skipErrorHandler: true,
    }),
  );
  view.rerender(<EditorFixture id={11} visible={false} />);
  view.rerender(<EditorFixture id={11} />);
  await act(async () =>
    tokenRequests[1].resolve(tokenResponse(11, 'Latest token')),
  );
  await act(async () =>
    tokenRequests[0].resolve(tokenResponse(11, 'Earlier token')),
  );
  expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue(
    'Latest token',
  );
});

test('a failed load of a new edit target cannot submit values from the previous token', async () => {
  const user = userEvent.setup();
  const view = render(<EditorFixture id={11} />);
  await act(async () => tokenRequests[0].resolve(tokenResponse(11, 'Token A')));
  expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('Token A');
  view.rerender(<EditorFixture id={22} />);
  await act(async () =>
    tokenRequests[1].resolve({
      data: { success: false, message: 'Token not found' },
    }),
  );
  const submit = screen.getByRole('button', { name: /提交/ });
  expect(submit).toBeDisabled();
  await user.click(submit);
  expect(API.put).not.toHaveBeenCalled();
});

test('a rejected token load keeps saving disabled and reopening can recover', async () => {
  const view = render(<EditorFixture id={11} />);
  await act(async () =>
    tokenRequests[0].reject(new Error('Connection failed')),
  );
  expect(screen.getByRole('button', { name: /提交/ })).toBeDisabled();
  view.rerender(<EditorFixture id={11} visible={false} />);
  view.rerender(<EditorFixture id={11} />);
  await act(async () =>
    tokenRequests[1].resolve(tokenResponse(11, 'Loaded token')),
  );
  expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue(
    'Loaded token',
  );
  expect(screen.getByRole('button', { name: /提交/ })).toBeEnabled();
});
