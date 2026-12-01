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
import React, { useContext } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { UserContext, UserProvider } from '..';
import { clearAuthentication } from '../../../helpers/authSession';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('axios', () => ({ default: { create: () => ({ post }) } }));

afterEach(() => {
  cleanup();
  clearAuthentication();
  localStorage.clear();
});

function SessionContent() {
  const [state] = useContext(UserContext);
  return <h1>{state.user?.username || 'Anonymous visitor'}</h1>;
}

test.each(['success', 'failure'])(
  'pending session shows a loading state without mounting pages, then resolves on %s',
  async (outcome) => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: { en: { translation: {} } } });
    let resolveRequest;
    let rejectRequest;
    post.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolveRequest = resolve;
          rejectRequest = reject;
        }),
    );

    render(
      <UserProvider>
        <SessionContent />
      </UserProvider>,
    );

    expect(screen.getByRole('status')).toBeVisible();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();

    await act(async () => {
      if (outcome === 'failure') {
        rejectRequest(new Error('Network unavailable'));
      } else {
        resolveRequest({
          status: 200,
          data: {
            success: true,
            data: {
              access_token: 'local-test-access',
              access_expires_at: 4102444800,
              session: { sid: 'session-local', current: true },
              user: { id: 7, username: 'Returning user', role: 1 },
            },
          },
        });
      }
    });

    expect(
      await screen.findByRole('heading', {
        name: outcome === 'success' ? 'Returning user' : 'Anonymous visitor',
      }),
    ).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  },
);
