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

export function applyFaviconToDom(url) {
  if (typeof document === 'undefined') return;

  const rawUrl = String(url || '').trim() || '/logo.png';
  const existing = document.querySelectorAll('link[rel~="icon"]');

  let nextUrl;
  try {
    nextUrl = new URL(rawUrl, window.location.href).href;
  } catch {
    nextUrl = 'data:,';
  }

  if (existing.length === 1 && existing[0].href === nextUrl) return;

  const link = document.createElement('link');
  link.rel = 'icon';
  link.href = nextUrl;
  existing.forEach((item) => item.remove());
  document.head.appendChild(link);
}
