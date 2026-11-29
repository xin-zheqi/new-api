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
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

import { useAffiliate } from '../use-affiliate'

const { api, getSelf } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  getSelf: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ api, getSelf }))

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({
    data: { success: true, data: 'invitation-code' },
  })
  api.post.mockReset().mockResolvedValue({ data: { success: true } })
  getSelf.mockReset().mockResolvedValue({ success: true })
})

test('disabled rewards do not request invitation codes or transfer balance', async () => {
  const { result } = renderHook(() => useAffiliate(false))
  await act(async () => {
    await result.current.refetch()
    expect(await result.current.transferQuota(500000)).toBe(false)
  })
  expect(result.current.affiliateLink).toBe('')
  expect(result.current.loading).toBe(false)
  expect(api.get).not.toHaveBeenCalled()
  expect(api.post).not.toHaveBeenCalled()
  expect(getSelf).not.toHaveBeenCalled()
})

test('enabled rewards load the invitation link and refresh the balance after transfer', async () => {
  const { result } = renderHook(() => useAffiliate(true))
  await waitFor(() =>
    expect(result.current.affiliateLink).toBe(
      `${window.location.origin}/sign-up?aff=invitation-code`
    )
  )
  await act(async () => {
    expect(await result.current.transferQuota(500000)).toBe(true)
  })
  expect(api.get).toHaveBeenCalledWith(
    '/api/user/aff',
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  )
  expect(api.post).toHaveBeenCalledWith('/api/user/aff_transfer', {
    quota: 500000,
  })
  expect(getSelf).toHaveBeenCalledOnce()
})

test('disabling rewards aborts an outstanding code request and ignores its late result', async () => {
  let finish!: (value: { data: { success: boolean; data: string } }) => void
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  api.get.mockReturnValueOnce(pending)
  const { result, rerender } = renderHook(
    ({ enabled }) => useAffiliate(enabled),
    { initialProps: { enabled: true } }
  )
  const signal = api.get.mock.calls[0][1].signal as AbortSignal
  rerender({ enabled: false })
  expect(signal.aborted).toBe(true)
  await act(async () => {
    finish({ data: { success: true, data: 'stale-code' } })
    await pending
  })
  expect(result.current.affiliateLink).toBe('')
  expect(result.current.loading).toBe(false)
})
