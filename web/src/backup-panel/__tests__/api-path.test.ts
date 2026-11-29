import { afterEach, describe, expect, it, vi } from 'vitest'

const originalUrl = window.location.href

afterEach(() => {
  window.history.replaceState(null, '', originalUrl)
  vi.resetModules()
})

describe('Panel API deployment paths', () => {
  it.each([
    { page: '/' },
    { page: '/backup/' },
    { page: '/backup/index.html?view=logs' },
  ])(
    'sends session and login requests to /backup/api from $page',
    async (route) => {
      window.history.replaceState(null, '', route.page)
      vi.resetModules()
      const open = vi.spyOn(XMLHttpRequest.prototype, 'open')
      vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(
        function (this: XMLHttpRequest) {
          Object.defineProperties(this, {
            status: { value: 200 },
            responseText: {
              value: JSON.stringify({ authenticated: true, username: 'admin' }),
            },
          })
          this.dispatchEvent(new ProgressEvent('loadend'))
        }
      )
      const { panelApi, readSession } = await import('../api')

      await expect(readSession()).resolves.toEqual({
        authenticated: true,
        username: 'admin',
      })
      await panelApi.post('/login', {
        username: 'admin',
        password: 'test-panel-password',
      })

      expect(
        open.mock.calls.map((call) => ({
          method: call[0],
          path: new URL(String(call[1]), window.location.href).pathname,
        }))
      ).toEqual([
        { method: 'GET', path: '/backup/api/session' },
        { method: 'POST', path: '/backup/api/login' },
      ])
    }
  )
})
