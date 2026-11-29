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
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { DEFAULT_LOGO } from '@/lib/constants'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { useSystemConfig } from '../use-system-config'

const initialState = useSystemConfigStore.getState()

beforeEach(() => {
  useSystemConfigStore.setState(initialState, true)
  document.head.innerHTML = '<link rel="icon" href="data:," />'
})

afterEach(() => {
  useSystemConfigStore.setState(initialState, true)
  localStorage.removeItem('system-config-storage')
  document.head.innerHTML = ''
})

describe('system favicon synchronization', () => {
  test('keeps the neutral icon until current settings arrive, even with cached branding', () => {
    const logo = 'https://images.example.com/cached.svg'
    useSystemConfigStore.setState({
      config: { ...initialState.config, logo },
      loadedLogoUrl: logo,
    })

    renderHook(() => useSystemConfig())

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe('data:,')

    act(() => useSystemConfigStore.getState().setConfig({ logo }))

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe(logo)
  })

  test('restores the bundled icon when settings clear the custom logo', () => {
    const logo = 'https://images.example.com/custom.svg'
    useSystemConfigStore.setState({
      config: { ...initialState.config, logo },
      loadedLogoUrl: logo,
      hasConfig: true,
    })
    renderHook(() => useSystemConfig())

    act(() => useSystemConfigStore.getState().setConfig({ logo: '' }))

    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href
    ).toBe(new URL(DEFAULT_LOGO, window.location.href).href)
  })
})
