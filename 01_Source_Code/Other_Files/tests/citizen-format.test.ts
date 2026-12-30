import { describe, expect, it } from 'vitest'
import { formatIstDate, formatIstDateTime } from '../../Frontend/src/features/citizen-format.js'

describe('citizen-format', () => {
  it('formats unambiguous IST dates for en, hi, mr without US MM/DD/YYYY', () => {
    const iso = '2026-12-29T19:00:00.000Z' // 2026-12-30 00:30 IST
    const en = formatIstDate(iso, 'en')
    expect(en).toContain('30')
    expect(en).toContain('Dec')
    expect(en).toContain('2026')
    expect(en).not.toMatch(/^\d{1,2}\/\d{1,2}\/\d{4}$/)

    const hi = formatIstDate(iso, 'hi')
    expect(hi.length).toBeGreaterThan(0)

    const mr = formatIstDate(iso, 'mr')
    expect(mr.length).toBeGreaterThan(0)
  })

  it('formats IST date-time with explicit IST suffix', () => {
    const iso = '2026-12-30T03:11:00.000Z' // 08:41 IST
    const en = formatIstDateTime(iso, 'en')
    expect(en).toContain('30 Dec')
    expect(en).toContain('08:41 IST')
  })
})
