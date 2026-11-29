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

import { beforeEach, describe, expect, test } from 'vitest';
import { applyFaviconToDom } from '../favicon';

describe('classic favicon', () => {
  beforeEach(() => {
    document.head.innerHTML = '<link rel="icon" href="/old-icon.png">';
  });

  test('replaces the bundled icon with the configured logo', () => {
    applyFaviconToDom('/configured-logo.png');

    expect(document.querySelectorAll('link[rel~="icon"]')).toHaveLength(1);
    expect(document.querySelector('link[rel~="icon"]').href).toBe(
      'http://localhost:3000/configured-logo.png',
    );
  });

  test('restores the bundled icon when loaded settings clear the custom logo', () => {
    applyFaviconToDom('');

    expect(document.querySelector('link[rel~="icon"]').href).toBe(
      'http://localhost:3000/logo.png',
    );
  });

  test('uses a neutral icon for an invalid logo URL', () => {
    applyFaviconToDom('http://[invalid');

    expect(document.querySelector('link[rel~="icon"]').href).toBe('data:,');
  });
});
