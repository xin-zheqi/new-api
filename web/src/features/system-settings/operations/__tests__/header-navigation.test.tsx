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
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { Route as OperationsRoute } from '@/routes/_authenticated/system-settings/operations/$section'

import { OperationsSettings } from '..'

let queryClient: QueryClient
let modules: string

async function renderNavigationSettings() {
  const root = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const route = createRoute({
    getParentRoute: () => authenticated,
    path: '/system-settings/operations/$section',
    beforeLoad: OperationsRoute.options.beforeLoad as (context: {
      params: { section: string }
    }) => void,
    component: OperationsSettings,
  })
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([route])]),
    history: createMemoryHistory({
      initialEntries: ['/system-settings/operations/header-navigation'],
    }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(() => router.load())
  return screen.findByRole('switch', { name: 'Homepage immersive mode' })
}

beforeEach(() => {
  modules = JSON.stringify({
    home: false,
    docs: false,
    pricing: { enabled: true, requireAuth: true },
  })
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/option/'
          ? [{ key: 'HeaderNavModules', value: modules }]
          : {},
    },
  }))
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

test('enabling immersive mode saves it while preserving existing navigation permissions', async () => {
  const toggle = await renderNavigationSettings()
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  await userEvent.click(toggle)
  await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  const request = vi.mocked(api.put).mock.calls[0][1] as {
    key: string
    value: string
  }
  expect(request.key).toBe('HeaderNavModules')
  expect(JSON.parse(request.value)).toMatchObject({
    homeImmersive: true,
    home: false,
    docs: false,
    pricing: { enabled: true, requireAuth: true },
  })
})

test('resetting navigation turns immersive mode off before saving', async () => {
  modules = JSON.stringify({ homeImmersive: true })
  expect(await renderNavigationSettings()).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await userEvent.click(
    screen.getByRole('button', { name: 'Reset to default' })
  )
  expect(
    screen.getByRole('switch', { name: 'Homepage immersive mode' })
  ).toHaveAttribute('aria-checked', 'false')
  await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  const request = vi.mocked(api.put).mock.calls[0][1] as { value: string }
  expect(JSON.parse(request.value).homeImmersive).toBe(false)
})

test.each(['not-json', '{"homeImmersive":"false"}'])(
  'legacy or malformed settings %s keep immersive mode off',
  async (value) => {
    modules = value
    expect(await renderNavigationSettings()).toHaveAttribute(
      'aria-checked',
      'false'
    )
  }
)

test('an unsuccessful save preserves the choice and permits retry', async () => {
  vi.mocked(api.put).mockResolvedValueOnce({
    data: { success: false, message: 'Save failed' },
  })
  const toggle = await renderNavigationSettings()
  await userEvent.click(toggle)
  await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(toggle).toHaveAttribute('aria-checked', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
})
