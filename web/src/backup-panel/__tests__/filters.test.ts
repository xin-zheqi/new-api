import { describe, expect, it } from 'vitest'

import {
  emptyFilters,
  filterParams,
  filterSchema,
  initialFilters,
} from '../filters'

describe('Bounded backup queries', () => {
  it('starts with a recent seven-day range and an open end to include new backups', () => {
    const filters = initialFilters()
    expect(filters.from).not.toBe('')
    expect(filters.to).toBe('')
    expect(filterSchema.safeParse(filters).success).toBe(true)
  })

  it('rejects a range over 31 days before performing an expensive query', () => {
    expect(
      filterSchema.safeParse({
        ...emptyFilters,
        from: '2026-10-01T00:00',
        to: '2026-11-17T00:00',
      }).success
    ).toBe(false)
  })

  it('allows an exact full ID across any date and omits dates from that direct lookup', () => {
    const filters = {
      ...emptyFilters,
      q: 'a'.repeat(64),
      from: '2026-01-01T00:00',
      to: '2026-11-17T00:00',
    }
    expect(filterSchema.safeParse(filters).success).toBe(true)
    expect(filterParams(filters)).toEqual({ q: 'a'.repeat(64) })
  })

  it('converts displayed MiB limits to bytes without changing duration seconds', () => {
    expect(
      filterParams({
        ...emptyFilters,
        min_bytes: '1.5',
        max_bytes: '3',
        min_duration: '10',
      })
    ).toEqual({ min_bytes: 1572864, max_bytes: 3145728, min_duration: '10' })
  })
})
