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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as OperationsRoute } from '@/routes/_authenticated/system-settings/operations/$section'

import { OperationsSettings } from '..'
import { SystemBehaviorSection } from '../../general/system-behavior-section'
import { getOperationsSectionNavItems } from '../section-registry'

let queryClient: QueryClient
let recordingEnabled: boolean

async function renderSafetySettings() {
  const root = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const operationsRoute = createRoute({
    getParentRoute: () => authenticated,
    path: '/system-settings/operations/$section',
    beforeLoad: OperationsRoute.options.beforeLoad as (context: {
      params: { section: string }
    }) => void,
    component: OperationsSettings,
  })
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([operationsRoute])]),
    history: createMemoryHistory({
      initialEntries: ['/system-settings/operations/model-safety-alignment'],
    }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(() => router.load())
  return screen.findByRole('switch', { name: 'Record upstream risk details' })
}

beforeEach(() => {
  recordingEnabled = true
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: [
        {
          key: 'UpstreamRiskRecordingEnabled',
          value: String(recordingEnabled),
        },
      ],
    },
  }))
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.restoreAllMocks()
})

test('operations settings includes a dedicated Model Safety Alignment navigation entry', () => {
  expect(getOperationsSectionNavItems(i18next.t)).toContainEqual(
    expect.objectContaining({
      title: 'Model Safety Alignment',
      url: '/system-settings/operations/model-safety-alignment',
    })
  )
})

test.each([true, false])(
  'loading the existing recording value %s and saving it unchanged does not write',
  async (enabled) => {
    recordingEnabled = enabled
    const toggle = await renderSafetySettings()
    expect(toggle).toHaveAttribute('aria-checked', String(enabled))
    expect(
      screen.getByRole('heading', { name: 'Model Safety Alignment' })
    ).toBeVisible()
    const save = screen.getByRole('button', { name: 'Save Changes' })
    await userEvent.click(save)
    expect(save).toBeEnabled()
    expect(api.put).not.toHaveBeenCalled()
  }
)

test.each([true, false])(
  'changing the existing recording value %s updates only its original option',
  async (enabled) => {
    recordingEnabled = enabled
    await userEvent.click(await renderSafetySettings())
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledExactlyOnceWith(
        '/api/option/',
        { key: 'UpstreamRiskRecordingEnabled', value: !enabled },
        expect.any(Object)
      )
    )
  }
)

test('a failed save preserves the selected value and allows retrying', async () => {
  vi.mocked(api.put).mockRejectedValueOnce(new Error('Unable to save'))
  const showError = vi.spyOn(toast, 'error')
  const toggle = await renderSafetySettings()
  await userEvent.click(toggle)
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }))

  await waitFor(() => expect(showError).toHaveBeenCalledWith('Unable to save'))
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  const retry = screen.getByRole('button', { name: 'Save Changes' })
  expect(retry).toBeEnabled()
  await userEvent.click(retry)
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
})

test('system behavior no longer exposes the upstream risk recording switch', () => {
  render(
    <QueryClientProvider client={queryClient}>
      <SystemBehaviorSection
        defaultValues={{
          DefaultCollapseSidebar: false,
          DemoSiteEnabled: false,
          SelfUseModeEnabled: false,
        }}
      />
    </QueryClientProvider>
  )
  expect(
    screen.queryByRole('switch', { name: 'Record upstream risk details' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('switch', { name: 'Default Collapse Sidebar' })
  ).toBeVisible()
})
