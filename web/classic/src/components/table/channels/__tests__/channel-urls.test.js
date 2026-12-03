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
import { expect, test } from 'vitest';
import {
  channelURLFormValues,
  serializeChannelURLs,
} from '../modals/channelURLs';

test.each(['random', 'round_robin', 'latency'])(
  'saving %s alternatives preserves their path prefix and reloads correctly',
  (strategy) => {
    const setting = serializeChannelURLs(
      1,
      'https://primary.example.com',
      [' https://alt.example.com/prefix/ '],
      strategy,
    );
    expect(setting).toEqual({
      base_urls: ['https://alt.example.com/prefix'],
      base_url_strategy: strategy,
    });
    expect(channelURLFormValues(JSON.stringify(setting))).toEqual(setting);
  },
);

test.each([
  ['https://primary.example.com/'],
  ['https://user:secret@alt.example.com'],
  ['https://alt.example.com?key=secret'],
  ['file:///tmp/file'],
  [''],
  Array.from({ length: 16 }, (_, index) => `https://alt-${index}.example.com`),
])('unsafe or duplicate alternatives cannot be submitted: %j', (...urls) => {
  expect(() =>
    serializeChannelURLs(1, 'https://primary.example.com', urls, 'random'),
  ).toThrow();
});

test('single URL and unsupported provider retain the original request path', () => {
  expect(serializeChannelURLs(1, '', [], 'latency')).toEqual({});
  expect(
    serializeChannelURLs(
      3,
      'https://primary.example.com',
      ['https://alternate.example.com'],
      'latency',
    ),
  ).toEqual({});
  expect(channelURLFormValues('invalid')).toEqual({
    base_urls: [],
    base_url_strategy: 'random',
  });
});

test('xAI keeps its official primary and saves an alternate entrance', () => {
  expect(
    serializeChannelURLs(48, '', ['https://alt.example/grok'], 'round_robin'),
  ).toEqual({
    base_urls: ['https://alt.example/grok'],
    base_url_strategy: 'round_robin',
  });
  expect(() =>
    serializeChannelURLs(48, '', ['https://api.x.ai'], 'random'),
  ).toThrow();
});
