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

import { describe, expect, test } from 'vitest';
import { isImmersiveHome } from '../headerNavModules';

describe('classic header navigation modules', () => {
  test('keeps immersive mode disabled for legacy or malformed settings', () => {
    expect(isImmersiveHome({ HeaderNavModules: 'not-json' }, '/')).toBe(false);
    expect(isImmersiveHome({ HeaderNavModules: '{"home":false}' }, '/')).toBe(
      false,
    );
    expect(
      isImmersiveHome({ HeaderNavModules: '{"homeImmersive":"false"}' }, '/'),
    ).toBe(false);
  });

  test('accepts persisted boolean strings and limits immersive mode to the home route', () => {
    const status = {
      HeaderNavModules: JSON.stringify({ homeImmersive: 'true' }),
    };

    expect(isImmersiveHome(status, '/')).toBe(true);
    expect(isImmersiveHome(status, '/pricing')).toBe(false);
  });
});
