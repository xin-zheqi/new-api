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
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { RecentActivity, UsagePreview } from '../ActivityPanels';

const start = new Date(2026, 10, 20, 8).getTime() / 1000;
const usage = Object.freeze({
  enabled: true,
  start_timestamp: start,
  end_timestamp: start + 7200,
  bucket_seconds: 3600,
  quota: 175,
  count: 8,
  token_used: 500,
  hourly: Object.freeze([
    Object.freeze({ created_at: start, count: 3, quota: 75, token_used: 200 }),
    Object.freeze({
      created_at: start + 7200,
      count: 5,
      quota: 100,
      token_used: 300,
    }),
  ]),
});

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('quota_display_type', 'USD');
  localStorage.setItem('quota_per_unit', '100');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

test('consumption is not labelled successful and error records do not imply billed usage', () => {
  render(
    <MemoryRouter>
      <RecentActivity
        state={{
          loading: false,
          error: null,
          data: {
            items: [
              {
                created_at: start,
                request_id: 'billed-stream',
                type: 2,
                model_name: 'research-model',
                token_name: 'research-token',
                quota: 125,
                prompt_tokens: 20,
                completion_tokens: 10,
              },
              {
                created_at: start + 1,
                request_id: 'failed-request',
                type: 5,
                model_name: 'failed-model',
                token_name: 'failed-token',
                quota: 999,
                prompt_tokens: 999,
                completion_tokens: 999,
              },
            ],
          },
        }}
        onRetry={vi.fn()}
        to='/console/log'
      />
    </MemoryRouter>,
  );

  const consumed = screen.getByRole('row', { name: /research-model/ });
  expect(within(consumed).getByText('消费')).toBeVisible();
  expect(within(consumed).queryByText('成功')).not.toBeInTheDocument();
  expect(within(consumed).getByText('30')).toBeVisible();
  expect(within(consumed).getByText('$1.25')).toBeVisible();
  const failed = screen.getByRole('row', { name: /failed-model/ });
  expect(within(failed).getByText('错误')).toBeVisible();
  expect(within(failed).getAllByText('—')).toHaveLength(2);
  expect(within(failed).queryByText('$9.99')).not.toBeInTheDocument();
  expect(within(failed).queryByText('1,998')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '使用日志' })).toHaveAttribute(
    'href',
    '/console/log',
  );
});

test('server-disabled statistics hide the preview instead of showing zero usage', () => {
  render(
    <MemoryRouter>
      <UsagePreview
        state={{ loading: false, error: null, data: { enabled: false } }}
        onRetry={vi.fn()}
        to='/console/dashboard'
      />
    </MemoryRouter>,
  );

  expect(screen.queryByRole('region')).not.toBeInTheDocument();
  expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
});

test('an empty successful activity response keeps the log entry without inventing records', () => {
  render(
    <MemoryRouter>
      <RecentActivity
        state={{ loading: false, error: null, data: { items: [] } }}
        onRetry={vi.fn()}
        to='/console/log'
      />
    </MemoryRouter>,
  );

  expect(screen.getByText('No usage records in the last 7 days')).toBeVisible();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '使用日志' })).toHaveAttribute(
    'href',
    '/console/log',
  );
});

test('an initial activity failure offers retry instead of reporting an empty history', () => {
  const retry = vi.fn();
  render(
    <MemoryRouter>
      <RecentActivity
        state={{ loading: false, error: new Error('Unavailable'), data: null }}
        onRetry={retry}
        to='/console/log'
      />
    </MemoryRouter>,
  );

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to load resources',
  );
  expect(
    screen.queryByText('No usage records in the last 7 days'),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test('a failed refresh retains the actual previous statistics date and values', () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 28, 12).getTime());
  const retry = vi.fn();
  render(
    <MemoryRouter>
      <UsagePreview
        state={{ loading: false, error: new Error('Unavailable'), data: usage }}
        onRetry={retry}
        to='/console/dashboard'
      />
    </MemoryRouter>,
  );

  const heading = screen.getByRole('heading', { name: /Usage overview/ });
  expect(screen.getByRole('slider', { name: 'Usage trend' })).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('11/20'),
  );
  expect(heading).not.toHaveTextContent(/Today|今日/);
  expect(screen.getByText('$1.7500')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Unable to refresh resources',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

test('the hourly chart exposes missing recorded hours as zero while retaining server totals', () => {
  render(
    <MemoryRouter>
      <UsagePreview
        state={{ loading: false, error: null, data: usage }}
        onRetry={vi.fn()}
        to='/console/dashboard'
      />
    </MemoryRouter>,
  );

  const chart = screen.getByRole('slider', { name: 'Usage trend' });
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/20, 10:00; 次数: 5; 消费: $1.0000; Token: 300',
  );
  fireEvent.keyDown(chart, { key: 'ArrowLeft' });
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/20, 09:00; 次数: 0; 消费: $0.0000; Token: 0',
  );
  fireEvent.keyDown(chart, { key: 'Home' });
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/20, 08:00; 次数: 3; 消费: $0.7500; Token: 200',
  );
  expect(screen.getByRole('button', { name: '消费' })).toHaveTextContent(
    '$1.7500',
  );
  expect(screen.getByRole('button', { name: '次数' })).toHaveTextContent('8');
  expect(screen.getByRole('button', { name: 'Token' })).toHaveTextContent(
    '500',
  );
  expect(screen.getByRole('link', { name: '数据看板' })).toHaveAttribute(
    'href',
    '/console/dashboard',
  );
});

test.each([
  [18000, ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00']],
  [10800, ['08:00', '09:00', '10:00', '11:00']],
  [7200, ['08:00', '09:00', '10:00']],
  [3600, ['08:00', '09:00']],
  [0, ['08:00']],
])(
  'the time axis represents the plotted %i-second interval without duplicate ticks',
  (duration, expected) => {
    render(
      <MemoryRouter>
        <UsagePreview
          state={{ data: { ...usage, end_timestamp: start + duration } }}
          to='/console/dashboard'
        />
      </MemoryRouter>,
    );

    const chart = screen.getByRole('slider', { name: 'Usage trend' });
    const ticks = chart.querySelectorAll('.classic-trend-axis-label');
    expect(Array.from(ticks, (tick) => tick.textContent)).toEqual(expected);
    const header = screen
      .getByRole('heading', { name: 'Usage overview' })
      .closest('header');
    const selectedTime = header.querySelector('time');
    expect(selectedTime).toHaveAttribute(
      'datetime',
      new Date((start + duration) * 1000).toISOString(),
    );
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(selectedTime).toHaveAttribute(
      'datetime',
      new Date(start * 1000).toISOString(),
    );
    expect(Array.from(ticks, (tick) => tick.textContent)).toEqual(expected);
  },
);

test.each([
  [
    300,
    3600,
    '08:05',
    ['08:00', '08:10', '08:20', '08:30', '08:40', '08:50', '09:00'],
  ],
  [
    900,
    10800,
    '08:15',
    ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00'],
  ],
  [900, 18000, '08:15', ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00']],
])(
  'a %i-second source bucket retains actual minute values across a %i-second range',
  (step, duration, nextTime, expectedTicks) => {
    render(
      <MemoryRouter>
        <UsagePreview
          state={{
            data: {
              ...usage,
              end_timestamp: start + duration,
              bucket_seconds: step,
              hourly: [
                usage.hourly[0],
                {
                  created_at: start + step,
                  count: 5,
                  quota: 100,
                  token_used: 300,
                },
              ],
            },
          }}
          to='/console/dashboard'
        />
      </MemoryRouter>,
    );
    const chart = screen.getByRole('slider', { name: 'Usage trend' });
    expect(chart).toHaveAttribute('aria-valuemax', String(duration / step));
    expect(
      chart.querySelector('polyline').getAttribute('points').split(' '),
    ).toHaveLength(duration / step + 1);
    fireEvent.keyDown(chart, { key: 'Home' });
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(chart).toHaveAttribute(
      'aria-valuetext',
      `11/20, ${nextTime}; 次数: 5; 消费: $1.0000; Token: 300`,
    );
    expect(
      Array.from(
        chart.querySelectorAll('.classic-trend-axis-label'),
        (tick) => tick.textContent,
      ),
    ).toEqual(expectedTicks);
    expect(screen.getByRole('button', { name: '次数' })).toHaveTextContent('8');
  },
);

test('cross-midnight ticks retain the date and hide with the chart', () => {
  const midnightStart = new Date(2026, 10, 20, 23).getTime() / 1000;
  render(
    <MemoryRouter>
      <UsagePreview
        state={{
          data: {
            ...usage,
            start_timestamp: midnightStart,
            end_timestamp: midnightStart + 7200,
          },
        }}
        to='/console/dashboard'
      />
    </MemoryRouter>,
  );

  const chart = screen.getByRole('slider', { name: 'Usage trend' });
  const ticks = chart.querySelectorAll('.classic-trend-axis-label');
  expect(Array.from(ticks, (tick) => tick.textContent)).toEqual([
    '11/2023:00',
    '11/2100:00',
    '11/2101:00',
  ]);
  for (const label of ['次数', '消费', 'Token']) {
    fireEvent.click(screen.getByRole('button', { name: label }));
  }
  expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  expect(
    screen
      .getByRole('heading', { name: 'Usage overview' })
      .closest('header')
      .querySelector('time'),
  ).toBeNull();
});

test.each([
  [0, '0'],
  [999, '999'],
  [1250, '1.25K'],
  [999999, '1M'],
  [21321000, '21.32M'],
  [999999999, '1B'],
  [1250000000, '1.25B'],
])(
  'token value %i uses %s consistently and retains its exact total',
  (tokens, label) => {
    const data = {
      ...usage,
      token_used: tokens,
      hourly: [{ ...usage.hourly[0], token_used: tokens }],
    };
    render(
      <MemoryRouter>
        <UsagePreview state={{ data }} to='/console/dashboard' />
      </MemoryRouter>,
    );

    const legend = screen.getByRole('button', { name: 'Token' });
    expect(legend.querySelector('strong')).toHaveTextContent(label);
    expect(legend.querySelector('strong')).toHaveAttribute(
      'title',
      tokens.toLocaleString('en'),
    );
    const chart = screen.getByRole('slider', { name: 'Usage trend' });
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(chart).toHaveAttribute(
      'aria-valuetext',
      `11/20, 08:00; 次数: 3; 消费: $0.7500; Token: ${label}`,
    );
    expect(chart).toHaveTextContent(label);
    expect(chart).toHaveTextContent('$0.75');
    expect(
      screen.queryByText(
        'Hourly aggregates; the current hour may be incomplete',
      ),
    ).not.toBeInTheDocument();
  },
);

test('all three metric legends toggle independently and can be re-enabled', () => {
  render(
    <MemoryRouter>
      <UsagePreview state={{ data: usage }} to='/console/dashboard' />
    </MemoryRouter>,
  );
  for (const name of ['次数', '消费', 'Token']) {
    const button = screen.getByRole('button', { name });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
  }
  expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  expect(screen.getByText('Select a metric to show its trend')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Token' }));
  expect(screen.getByRole('slider')).toHaveAttribute(
    'aria-valuetext',
    '11/20, 10:00; Token: 300',
  );
});

test('tapping the chart selects the corresponding time and exposes labelled values', () => {
  render(
    <MemoryRouter>
      <UsagePreview state={{ data: usage }} to='/console/dashboard' />
    </MemoryRouter>,
  );
  const chart = screen.getByRole('slider', { name: 'Usage trend' });
  vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    width: 500,
  });
  fireEvent(
    chart,
    new MouseEvent('pointerdown', { clientX: 0, bubbles: true }),
  );
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/20, 08:00; 次数: 3; 消费: $0.7500; Token: 200',
  );
  expect(chart).toHaveTextContent('次数');
  expect(chart).toHaveTextContent('消费');
  expect(chart).toHaveTextContent('Token');
});

test('the time selector offers every requested period and returns the selected duration', () => {
  const onRangeChange = vi.fn();
  render(
    <MemoryRouter>
      <UsagePreview
        state={{ data: usage }}
        to='/console/dashboard'
        onRangeChange={onRangeChange}
      />
    </MemoryRouter>,
  );
  const select = screen.getByRole('combobox', { name: 'Usage period' });
  expect(
    within(select)
      .getAllByRole('option')
      .map((option) => option.value),
  ).toEqual([
    'today',
    '3600',
    '10800',
    '18000',
    '43200',
    '86400',
    '259200',
    '604800',
    '1296000',
    '2592000',
  ]);
  fireEvent.change(select, { target: { value: '2592000' } });
  expect(onRangeChange).toHaveBeenCalledWith('2592000');
});

test('multi-day previews combine hours into local days without changing range totals', () => {
  const data = { ...usage, end_timestamp: start + 3 * 86400 };
  render(
    <MemoryRouter>
      <UsagePreview state={{ data }} to='/console/dashboard' range='259200' />
    </MemoryRouter>,
  );
  const chart = screen.getByRole('slider');
  fireEvent.keyDown(chart, { key: 'Home' });
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/20; 次数: 8; 消费: $1.7500; Token: 500',
  );
  expect(chart).toHaveAttribute('aria-valuemax', '3');
  fireEvent.keyDown(chart, { key: 'ArrowRight' });
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    '11/21; 次数: 0; 消费: $0.0000; Token: 0',
  );
});
