import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PublicLayout } from '@/components/layout'
import { PromoPopup } from '@/components/promo-popup'
import { api } from '@/lib/api'

import { Home } from '..'

let queryClient: QueryClient
let content: string
let immersive: boolean

async function renderHome(path = '/') {
  const root = createRootRoute()
  const homeRoute = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        <Home />
        <PromoPopup />
      </>
    ),
  })
  const otherRoute = createRoute({
    getParentRoute: () => root,
    path: '/other',
    component: () => <PublicLayout>Other page</PublicLayout>,
  })
  const router = createRouter({
    routeTree: root.addChildren([homeRoute, otherRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await act(() => router.load())
}

beforeEach(() => {
  content = '# Custom homepage'
  immersive = true
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/home_page_content') {
      return { data: { success: true, data: content } }
    }
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: {
            HeaderNavModules: JSON.stringify({ homeImmersive: immersive }),
            promo_popup_content: 'Keep this notification',
          },
        },
      }
    }
    return { data: { success: true, data: '' } }
  })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

test('immersive Markdown removes page chrome and navigation spacing while retaining popups', async () => {
  await renderHome()
  await screen.findByRole('heading', { name: 'Custom homepage' })
  await waitFor(() =>
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  )
  expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument()
  expect(screen.queryByRole('main')).not.toBeInTheDocument()
  expect(document.querySelector('.max-w-6xl')).toBeNull()
  expect(
    await screen.findByRole('complementary', { name: 'Promotional popup' })
  ).toBeVisible()
})

test('normal homepage keeps navigation and content padding', async () => {
  immersive = false
  await renderHome()
  const main = await screen.findByRole('main')
  expect(
    await within(main).findByRole('heading', { name: 'Custom homepage' })
  ).toBeVisible()
  expect(screen.getByRole('banner')).toBeVisible()
  expect(main).toHaveClass('pt-20')
})

test('immersive custom HTML renders full width without navigation', async () => {
  content = '<section><h1>Custom HTML homepage</h1></section>'
  await renderHome()
  await waitFor(() => {
    const shadow = document.querySelector('.custom-home-content')?.shadowRoot
    expect(shadow?.textContent).toContain('Custom HTML homepage')
  })
  expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  expect(document.querySelector('main')).toBeNull()
})

test('immersive URL homepage retains the custom frame and its sandbox', async () => {
  content = 'https://homepage.example.com/'
  await renderHome()
  const frame = await screen.findByTitle('Custom Home Page')
  expect(frame).toHaveAttribute('src', content)
  expect(frame).toHaveAttribute(
    'sandbox',
    expect.stringContaining('allow-top-navigation-by-user-activation')
  )
  await waitFor(() =>
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  )
})

test('immersive homepage setting leaves other public pages with their navigation', async () => {
  await renderHome('/other')
  expect(await screen.findByText('Other page')).toBeVisible()
  expect(screen.getByRole('banner')).toBeVisible()
})
