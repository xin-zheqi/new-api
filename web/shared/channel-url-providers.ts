/*
Copyright (C) 2023-2026 QuantumNous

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

// Keep both editors on the same capability list as model.SupportsMultipleBaseURLs.
// An empty default means the administrator must provide the primary entrance.
export const channelURLDefaults = new Map<number, string>([
  [1, 'https://api.openai.com'],
  [14, 'https://api.anthropic.com'],
  [24, 'https://generativelanguage.googleapis.com'],
  [27, 'https://api.perplexity.ai'],
  [42, 'https://api.mistral.ai'],
  [43, 'https://api.deepseek.com'],
  [48, 'https://api.x.ai'],
  [55, 'https://api.openai.com'],
  [59, ''],
  [60, ''],
])
