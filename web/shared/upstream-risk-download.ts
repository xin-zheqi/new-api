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
type DownloadFile = {
  stream: ReadableStream<Uint8Array>
  filename: string
  contentType: string
}

type WritableDownload = {
  write: (chunk: Uint8Array) => Promise<void>
  close: () => Promise<void>
  abort: () => Promise<void>
}

type SavePickerWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{
    createWritable: () => Promise<WritableDownload>
  }>
}

// Prefer writing directly to the administrator's computer. The fallback is
// browser memory only and bounded so a large export cannot exhaust the tab.
export async function downloadUpstreamRiskFile(
  fetchFile: () => Promise<DownloadFile>,
  fallbackName: string,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted()
  const picker = (window as SavePickerWindow).showSaveFilePicker
  const handle = picker
    ? await picker.call(window, { suggestedName: fallbackName })
    : undefined
  signal.throwIfAborted()
  const file = await fetchFile()
  const reader = file.stream.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  let writable: WritableDownload | undefined
  const parts: Uint8Array[] = []
  let total = 0
  try {
    writable = await handle?.createWritable()
    while (true) {
      signal.throwIfAborted()
      const item = await reader.read()
      signal.throwIfAborted()
      if (item.done) break
      if (writable) await writable.write(item.value)
      else {
        total += item.value.byteLength
        if (total > 128 * 1024 * 1024) {
          throw new Error(
            'Export is too large; narrow the filters and try again'
          )
        }
        parts.push(item.value)
      }
    }
    if (writable) {
      await writable.close()
      writable = undefined
      return
    }
    const blob = new Blob(parts as BlobPart[], { type: file.contentType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.filename || fallbackName
    document.body.appendChild(link)
    try {
      link.click()
    } finally {
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
    await writable?.abort().catch(() => undefined)
  }
}
