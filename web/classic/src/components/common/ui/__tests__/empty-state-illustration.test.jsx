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
import { Button, Empty } from '@douyinfe/semi-ui';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, test, vi } from 'vitest';
import EmptyStateIllustration from '../EmptyStateIllustration';

afterEach(cleanup);

test('decorative empty artwork preserves readable text and the available action', async () => {
  const onRetry = vi.fn();
  const { container } = render(
    <Empty
      image={<EmptyStateIllustration />}
      title='No records'
      description='Adjust the filters to find records.'
    >
      <Button onClick={onRetry}>Reset filters</Button>
    </Empty>,
  );

  expect(screen.getByText('No records')).toBeVisible();
  expect(screen.getByText('Adjust the filters to find records.')).toBeVisible();
  const artwork = container.querySelector('svg');
  expect(artwork).toHaveAttribute('aria-hidden', 'true');
  expect(artwork).toHaveAttribute('focusable', 'false');
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
  expect(onRetry).toHaveBeenCalledOnce();
});

test('caller dimensions are preserved when reusing the artwork in compact lists', () => {
  const { container } = render(
    <EmptyStateIllustration style={{ width: 80, height: 80 }} />,
  );

  expect(container.querySelector('svg')).toHaveStyle({
    width: '80px',
    height: '80px',
  });
});
