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
import { DEFAULT_LOGO } from './constants'

export function applyFaviconToDom(url: string) {
  if (typeof document === 'undefined') return
  let next: string
  try {
    next = new URL(url.trim() || DEFAULT_LOGO, window.location.href).href
  } catch {
    // Fall back to the bundled icon if a configured URL is malformed.
    next = new URL(DEFAULT_LOGO, window.location.href).href
  }
  const existing =
    document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')
  if (existing.length === 1 && existing[0].href === next) return
  const link = document.createElement('link')
  link.rel = 'icon'
  link.href = next
  existing.forEach((item) => item.remove())
  document.head.appendChild(link)
}
