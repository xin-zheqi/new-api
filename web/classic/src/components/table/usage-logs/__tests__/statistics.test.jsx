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
import { afterEach, expect, test, vi } from 'vitest';
import LogsActions from '../UsageLogsActions';

afterEach(cleanup);

test('the compact summary renders server totals and preserves exact token count', () => {
  localStorage.setItem('quota_per_unit', '500000');
  render(
    <LogsActions
      stat={{
        quota: 42000,
        count: 12500,
        token: 1250000000,
        rpm: 28,
        tpm: 45000,
      }}
      loadingStat={false}
      showStat
      compactMode={false}
      setCompactMode={vi.fn()}
      t={(key) => key}
    />,
  );
  expect(screen.getByText('请求次数')).toBeInTheDocument();
  expect(screen.getByText('12.5k')).toHaveAttribute('title', '12500');
  expect(screen.getByText('Token')).toBeInTheDocument();
  expect(screen.getByText('1.3B')).toHaveAttribute('title', '1250000000');
  expect(screen.getByText('RPM')).toBeInTheDocument();
  expect(screen.getByText('TPM')).toBeInTheDocument();
});

test('unavailable totals show an unavailable value rather than a stale or zero amount', () => {
  render(
    <LogsActions
      stat={null}
      loadingStat={false}
      showStat={false}
      compactMode={false}
      setCompactMode={vi.fn()}
      t={(key) => key}
    />,
  );
  expect(screen.getAllByText('—')).toHaveLength(5);
});

test('historical token totals are not presented as complete while normalization is pending', () => {
  render(
    <LogsActions
      stat={{
        count: 12,
        quota: 500000,
        token: 1000,
        tpm: 800,
        rpm: 5,
        token_pending: true,
        tpm_pending: true,
      }}
      loadingStat={false}
      showStat
      compactMode={false}
      setCompactMode={vi.fn()}
      t={(key) => key}
    />,
  );
  expect(screen.getByText('12')).toHaveAttribute('title', '12');
  expect(screen.getByText('5')).toBeInTheDocument();
  expect(screen.getAllByTitle('计算中')).toHaveLength(2);
  expect(screen.getAllByText('—')).toHaveLength(2);
  expect(screen.queryByText('1k')).not.toBeInTheDocument();
});
