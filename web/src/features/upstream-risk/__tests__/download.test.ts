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

import { downloadUpstreamRiskFile } from '../../../../shared/upstream-risk-download'

const file = (stream: ReadableStream<Uint8Array>) => ({
  stream,
  filename: 'record-42.txt',
  contentType: 'text/plain',
})

afterEach(() => vi.unstubAllGlobals())

test('fallback download uses the server filename and releases its object URL', async () => {
  vi.stubGlobal('showSaveFilePicker', undefined)
  const create = vi.fn().mockReturnValue('blob:risk-export')
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    }
  )
  const links: { name: string; url: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
    function (this: HTMLAnchorElement) {
      links.push({ name: this.download, url: this.href })
    }
  )
  vi.useFakeTimers()
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('request body'))
        controller.close()
      },
    })
    await downloadUpstreamRiskFile(
      async () => file(stream),
      'report.txt',
      new AbortController().signal
    )
    expect(links).toEqual([{ name: 'record-42.txt', url: 'blob:risk-export' }])
    expect(create.mock.calls[0][0]).toBeInstanceOf(Blob)
    expect(document.querySelector('a[download]')).toBeNull()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:risk-export')
  } finally {
    vi.useRealTimers()
  }
})

test('a network stream failure aborts the destination instead of saving a partial file', async () => {
  const writable = {
    write: vi.fn(),
    close: vi.fn(),
    abort: vi.fn().mockResolvedValue(undefined),
  }
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn().mockResolvedValue({ createWritable: async () => writable })
  )
  const failure = new Error('connection lost')
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(failure)
    },
  })
  await expect(
    downloadUpstreamRiskFile(
      async () => file(stream),
      'report.txt',
      new AbortController().signal
    )
  ).rejects.toBe(failure)
  expect(writable.abort).toHaveBeenCalledOnce()
  expect(writable.close).not.toHaveBeenCalled()
})

test('direct file saving writes each network chunk then closes the file', async () => {
  const writable = { write: vi.fn(), close: vi.fn(), abort: vi.fn() }
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn().mockResolvedValue({ createWritable: async () => writable })
  )
  const first = new Uint8Array([1, 2])
  const second = new Uint8Array([3])
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first)
      controller.enqueue(second)
      controller.close()
    },
  })

  await downloadUpstreamRiskFile(
    async () => file(stream),
    'report.txt',
    new AbortController().signal
  )

  expect(writable.write.mock.calls).toEqual([[first], [second]])
  expect(writable.close).toHaveBeenCalledOnce()
  expect(writable.abort).not.toHaveBeenCalled()
})

test('cancel aborts the destination and stops reading the network stream', async () => {
  const cancellation = new AbortController()
  const writable = {
    write: vi.fn().mockImplementation(() => cancellation.abort()),
    close: vi.fn(),
    abort: vi.fn().mockResolvedValue(undefined),
  }
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn().mockResolvedValue({ createWritable: async () => writable })
  )
  const cancel = vi.fn()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1]))
    },
    cancel,
  })

  await expect(
    downloadUpstreamRiskFile(
      async () => file(stream),
      'report.txt',
      cancellation.signal
    )
  ).rejects.toMatchObject({ name: 'AbortError' })

  expect(cancel).toHaveBeenCalledOnce()
  expect(writable.abort).toHaveBeenCalledOnce()
  expect(writable.close).not.toHaveBeenCalled()
})

test('dismissing the file picker sends no export request', async () => {
  vi.stubGlobal(
    'showSaveFilePicker',
    vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError'))
  )
  const fetchFile = vi.fn()

  await expect(
    downloadUpstreamRiskFile(
      fetchFile,
      'report.txt',
      new AbortController().signal
    )
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetchFile).not.toHaveBeenCalled()
})
