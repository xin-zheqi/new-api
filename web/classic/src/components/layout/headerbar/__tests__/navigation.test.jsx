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
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test } from 'vitest';
import Navigation from '../Navigation';

afterEach(cleanup);

test('header hides the catalog without changing shared links or guest console access', () => {
  const links = [
    { itemKey: 'home', text: 'Home', to: '/' },
    { itemKey: 'console', text: 'Console', to: '/console' },
    { itemKey: 'pricing', text: 'Model catalog', to: '/pricing' },
    {
      itemKey: 'docs',
      text: 'Docs',
      isExternal: true,
      externalLink: 'https://example.invalid/docs',
    },
  ];
  render(
    <MemoryRouter>
      <Navigation
        mainNavLinks={links}
        isMobile={false}
        isLoading={false}
        userState={{}}
      />
    </MemoryRouter>,
  );
  expect(
    screen.queryByRole('link', { name: 'Model catalog' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Console' })).toHaveAttribute(
    'href',
    '/login',
  );
  expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
    'href',
    '/',
  );
  expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute(
    'href',
    'https://example.invalid/docs',
  );
  expect(links.map((link) => link.itemKey)).toEqual([
    'home',
    'console',
    'pricing',
    'docs',
  ]);
});
