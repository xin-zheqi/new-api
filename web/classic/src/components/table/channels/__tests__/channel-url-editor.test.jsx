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
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, expect, test } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import ChannelURLEditor from '../modals/ChannelURLEditor';

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);
afterEach(cleanup);

function Fixture(props) {
  const [urls, setURLs] = useState(props.urls || []);
  const [strategy, setStrategy] = useState('random');
  return (
    <ChannelURLEditor
      urls={urls}
      strategy={strategy}
      onURLsChange={setURLs}
      onStrategyChange={setStrategy}
      disabled={props.disabled}
    />
  );
}

test('adding and removing entrances shows strategy only when multiple URLs exist', () => {
  render(<Fixture />);
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add URL' }));
  const input = screen.getByRole('textbox', { name: 'Alternative URL 1' });
  fireEvent.change(input, {
    target: { value: 'https://alternate.example.com' },
  });
  expect(input).toHaveValue('https://alternate.example.com');
  expect(screen.getByText('URL selection strategy')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Remove URL 1' }));
  expect(screen.queryByText('URL selection strategy')).not.toBeInTheDocument();
});

test('locked and maximum-size configurations cannot add more entrances', () => {
  const view = render(<Fixture disabled />);
  expect(screen.getByRole('button', { name: 'Add URL' })).toBeDisabled();
  view.unmount();
  render(
    <Fixture
      urls={Array.from(
        { length: 15 },
        (_, index) => `https://alt-${index}.example.com`,
      )}
    />,
  );
  expect(screen.getByRole('button', { name: 'Add URL' })).toBeDisabled();
});
