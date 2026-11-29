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
import { afterEach, expect, test, vi } from 'vitest'

import { getUpstreamRiskDownload } from '../api'

vi.mock('@/lib/api', async () => {
  const { default: axios } = await import('axios')
  return { api: axios.create({ baseURL: 'https://panel.test' }) }
})

afterEach(() => vi.unstubAllGlobals())

test('a rejected oversized export tells the administrator to narrow filters', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('', { status: 413 }))
  )

  await expect(
    getUpstreamRiskDownload(
      '/api/upstream-risk/export',
      new AbortController().signal
    )
  ).rejects.toThrow('Export is too large; narrow the filters and try again')
})

test('a prepared archive remains a readable download with its server filename', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response('archive bytes', {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="upstream-risk.zip"',
        },
      })
    )
  )

  const result = await getUpstreamRiskDownload(
    '/api/upstream-risk/export',
    new AbortController().signal
  )

  expect(result.filename).toBe('upstream-risk.zip')
  expect(await new Response(result.stream).text()).toBe('archive bytes')
})
