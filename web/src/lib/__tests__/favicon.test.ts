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
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { DEFAULT_LOGO } from '../constants'
import { applyFaviconToDom } from '../dom-utils'

beforeEach(() => {
  document.head.innerHTML = '<link rel="icon" href="/logo.png" />'
})

afterEach(() => {
  document.head.innerHTML = ''
})

describe('site favicon', () => {
  test('uses the custom logo for the browser tab and replaces duplicate icons', () => {
    document.head.insertAdjacentHTML(
      'beforeend',
      '<link rel="shortcut icon" type="image/png" href="/stale.png" />'
    )

    applyFaviconToDom('https://images.example.com/site.svg')

    const icons =
      document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')
    expect(icons).toHaveLength(1)
    expect(icons[0].href).toBe('https://images.example.com/site.svg')
    expect(icons[0].hasAttribute('type')).toBe(false)
  })

  test('updates the custom icon when the configured logo changes', () => {
    applyFaviconToDom('https://images.example.com/first.png')
    applyFaviconToDom('https://images.example.com/second.ico')

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe('https://images.example.com/second.ico')
    expect(document.querySelectorAll('link[rel~="icon"]')).toHaveLength(1)
  })

  test('restores the bundled icon when the custom logo is cleared', () => {
    applyFaviconToDom('https://images.example.com/custom.png')

    applyFaviconToDom('   ')

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe(new URL(DEFAULT_LOGO, window.location.href).href)
  })

  test('restores the bundled icon when a stored URL is malformed', () => {
    applyFaviconToDom('https://images.example.com/custom.png')

    applyFaviconToDom('https://[')

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe(new URL(DEFAULT_LOGO, window.location.href).href)
  })
})
