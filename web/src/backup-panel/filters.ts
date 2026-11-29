import { z } from 'zod'

const boundedNumber = z
  .string()
  .refine(
    (value) =>
      value === '' ||
      (Number.isFinite(Number(value)) &&
        Number(value) >= 0 &&
        Number(value) <= 1e9)
  )
const date = z
  .string()
  .refine((value) => value === '' || !Number.isNaN(new Date(value).getTime()))

export const filterSchema = z
  .object({
    q: z.string().max(256),
    host: z.string().max(256),
    node: z.string().max(256),
    tag: z.string().max(256),
    path: z.string().max(512),
    from: date,
    to: date,
    min_bytes: boundedNumber,
    max_bytes: boundedNumber,
    min_duration: boundedNumber,
    max_duration: boundedNumber,
  })
  .refine((v) => {
    if (/^[a-f0-9]{64}$/i.test(v.q.trim())) return true
    const end = v.to ? new Date(v.to).getTime() : Date.now()
    const start = v.from ? new Date(v.from).getTime() : end - 7 * 86400000
    return start <= end && end - start <= 31 * 86400000
  })
  .refine(
    (v) =>
      !v.min_bytes || !v.max_bytes || Number(v.min_bytes) <= Number(v.max_bytes)
  )
  .refine(
    (v) =>
      !v.min_duration ||
      !v.max_duration ||
      Number(v.min_duration) <= Number(v.max_duration)
  )

export type Filters = z.infer<typeof filterSchema>
export const emptyFilters: Filters = {
  q: '',
  host: '',
  node: '',
  tag: '',
  path: '',
  from: '',
  to: '',
  min_bytes: '',
  max_bytes: '',
  min_duration: '',
  max_duration: '',
}

export function filterParams(
  filters: Filters
): Record<string, string | number> {
  const result: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue
    if (
      (key === 'from' || key === 'to') &&
      /^[a-f0-9]{64}$/i.test(filters.q.trim())
    ) {
      continue
    }
    if (key === 'from' || key === 'to') {
      result[key] = new Date(value).toISOString()
    } else if (key === 'min_bytes' || key === 'max_bytes') {
      result[key] = Math.round(Number(value) * 1024 * 1024)
    } else result[key] = value.trim()
  }
  return result
}

export function initialFilters(): Filters {
  const start = new Date(Date.now() - 7 * 86400000)
  start.setMinutes(start.getMinutes() - start.getTimezoneOffset())
  return { ...emptyFilters, from: start.toISOString().slice(0, 16) }
}
