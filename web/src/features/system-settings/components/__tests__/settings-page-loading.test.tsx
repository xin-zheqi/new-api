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
import { act, render, screen } from '@testing-library/react'
import { lazy, type ComponentType } from 'react'
import { expect, test } from 'vitest'

import { SettingsPage } from '../settings-page'

test('a pending settings form preserves its page title and shows loading until the form is ready', async () => {
  let resolveSection!: (module: { default: ComponentType }) => void
  const DeferredSection = lazy(
    () =>
      new Promise<{ default: ComponentType }>((resolve) => {
        resolveSection = resolve
      })
  )
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClient.setQueryData(['system-options'], { success: true, data: [] })
  const root = createRootRoute()
  const settingsRoute = createRoute({
    getParentRoute: () => root,
    path: '/settings/$section',
    component: () => (
      <SettingsPage
        routePath='/settings/$section'
        defaultSettings={{ enabled: true }}
        defaultSection='general'
        getSectionMeta={() => ({ titleKey: 'System Settings' })}
        getSectionContent={() => <DeferredSection />}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([settingsRoute]),
    history: createMemoryHistory({ initialEntries: ['/settings/general'] }),
  })

  try {
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await act(() => router.load())

    expect(
      screen.getByRole('heading', { name: 'System Settings' })
    ).toBeVisible()
    expect(screen.getByText('Loading settings...')).toBeVisible()

    await act(async () => {
      resolveSection({
        default: () => <button type='button'>Save Test Settings</button>,
      })
    })

    expect(
      await screen.findByRole('button', { name: 'Save Test Settings' })
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'System Settings' })
    ).toBeVisible()
    expect(screen.queryByText('Loading settings...')).not.toBeInTheDocument()
  } finally {
    queryClient.clear()
  }
})
