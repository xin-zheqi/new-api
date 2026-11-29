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

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { getLogo, getSystemName } from '../utils';

describe('classic site branding', () => {
  beforeEach(() => {
    localStorage.removeItem('system_name');
    localStorage.removeItem('logo');
  });

  afterEach(() => {
    localStorage.removeItem('system_name');
    localStorage.removeItem('logo');
  });

  test('keeps the default name and logo when no configuration is available', () => {
    expect(getSystemName()).toBe('New API');
    expect(getLogo()).toBe('/logo.png');
    expect(getSystemName({})).toBe('New API');
    expect(getLogo({})).toBe('/logo.png');
  });

  test('uses cached branding while status has not supplied those fields', () => {
    localStorage.setItem('system_name', 'Cached site');
    localStorage.setItem('logo', '/cached-logo.png');

    expect(getSystemName()).toBe('Cached site');
    expect(getLogo()).toBe('/cached-logo.png');
    expect(getSystemName(null)).toBe('Cached site');
    expect(getLogo(null)).toBe('/cached-logo.png');
    expect(getSystemName({ logo: '/live-logo.png' })).toBe('Cached site');
    expect(getLogo({ system_name: 'Live site' })).toBe('/cached-logo.png');
  });

  test('immediately uses live status instead of an older cached value', () => {
    localStorage.setItem('system_name', 'Cached site');
    localStorage.setItem('logo', '/cached-logo.png');
    const status = { system_name: 'Live site', logo: '/live-logo.png' };

    expect(getSystemName(status)).toBe('Live site');
    expect(getLogo(status)).toBe('/live-logo.png');
    expect(getSystemName({ ...status, system_name: 'Updated site' })).toBe(
      'Updated site',
    );
    expect(getLogo({ ...status, logo: '/updated-logo.png' })).toBe(
      '/updated-logo.png',
    );
  });

  test.each(['', null])(
    'clearing live branding to %s restores defaults without reviving stale cache',
    (empty) => {
      localStorage.setItem('system_name', 'Cached site');
      localStorage.setItem('logo', '/cached-logo.png');

      expect(getSystemName({ system_name: empty })).toBe('New API');
      expect(getLogo({ logo: empty })).toBe('/logo.png');
    },
  );
});
