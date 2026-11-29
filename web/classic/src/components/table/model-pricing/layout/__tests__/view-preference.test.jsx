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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import PricingPage from '../PricingPage';
import { resetPricingFilters } from '../../../../../helpers/utils';

vi.mock('../../../../../hooks/model-pricing/useModelPricingData', () => ({
  useModelPricingData: () => ({}),
}));
vi.mock('../../../../../hooks/common/useIsMobile', () => ({
  useIsMobile: () => false,
  MOBILE_BREAKPOINT: 768,
}));
vi.mock('../PricingSidebar', () => ({ default: () => null }));
vi.mock('../../modal/ModelDetailSideSheet', () => ({ default: () => null }));
vi.mock('../content/PricingContent', () => ({
  default: ({ viewMode, setViewMode }) => (
    <div>
      <output>{viewMode}</output>
      <button onClick={() => setViewMode('card')}>Card view</button>
      <button onClick={() => setViewMode('table')}>Table view</button>
    </div>
  ),
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test.each([null, 'unsupported'])(
  'uses the table for a missing or invalid view preference: %s',
  (saved) => {
    if (saved) localStorage.setItem('classic-pricing-view-mode', saved);
    render(<PricingPage />);
    expect(screen.getByRole('status')).toHaveTextContent('table');
  },
);

test('restores the chosen view and preserves a new choice after remount', () => {
  localStorage.setItem('classic-pricing-view-mode', 'card');
  const page = render(<PricingPage />);
  expect(screen.getByRole('status')).toHaveTextContent('card');
  fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
  expect(screen.getByRole('status')).toHaveTextContent('table');
  page.unmount();
  render(<PricingPage />);
  expect(screen.getByRole('status')).toHaveTextContent('table');
});

test('switching views still works when browser storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  render(<PricingPage />);
  expect(screen.getByRole('status')).toHaveTextContent('table');
  fireEvent.click(screen.getByRole('button', { name: 'Card view' }));
  expect(screen.getByRole('status')).toHaveTextContent('card');
});

test('resetting model filters does not replace the chosen layout', () => {
  const setViewMode = vi.fn();
  const setFilterVendor = vi.fn();
  const handleChange = vi.fn();
  resetPricingFilters({ setViewMode, setFilterVendor, handleChange });
  expect(setViewMode).not.toHaveBeenCalled();
  expect(setFilterVendor).toHaveBeenCalledWith('all');
  expect(handleChange).toHaveBeenCalledWith('');
});
