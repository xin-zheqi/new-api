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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { statusQueryOptions, useStatus } from '../use-status'

const initialState = useSystemConfigStore.getState()
let client: QueryClient

beforeEach(() => {
  localStorage.clear()
  useSystemConfigStore.setState(initialState, true)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
  useSystemConfigStore.setState(initialState, true)
  localStorage.clear()
})

test('early branding and status consumers share a request and replace stale stored configuration', async () => {
  localStorage.setItem(
    'status',
    JSON.stringify({ system_name: 'Old site', register_enabled: false })
  )
  let resolveRequest!: (value: {
    data: { data: Record<string, unknown> }
  }) => void
  const get = vi.spyOn(api, 'get').mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveRequest = resolve
      })
  )
  const earlyStatus = client.fetchQuery(statusQueryOptions)
  const wrapper = (props: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useStatus(), { wrapper })

  expect(result.current.status?.system_name).toBe('Old site')
  expect(useSystemConfigStore.getState().loading).toBe(true)

  await act(async () => {
    resolveRequest({
      data: {
        data: {
          system_name: 'Current site',
          register_enabled: true,
          logo: '/current.svg',
        },
      },
    })
    await earlyStatus
  })

  await waitFor(() =>
    expect(result.current.status?.register_enabled).toBe(true)
  )
  expect(result.current.status?.system_name).toBe('Current site')
  expect(useSystemConfigStore.getState().config.logo).toBe('/current.svg')
  expect(useSystemConfigStore.getState().loading).toBe(false)
  expect(get).toHaveBeenCalledTimes(1)
})

test('failed status loading ends the branding skeleton without discarding stored configuration', async () => {
  const failure = new Error('network unavailable')
  useSystemConfigStore.setState({
    config: { ...initialState.config, systemName: 'Existing site' },
  })
  vi.spyOn(api, 'get').mockRejectedValue(failure)

  await expect(client.fetchQuery(statusQueryOptions)).rejects.toBe(failure)

  expect(useSystemConfigStore.getState().loading).toBe(false)
  expect(useSystemConfigStore.getState().config.systemName).toBe(
    'Existing site'
  )
  expect(useSystemConfigStore.getState().hasConfig).toBe(false)
})
