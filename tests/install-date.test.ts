import { describe, expect, test } from 'bun:test'
import { plausibleInstallDate } from '@system-cleaner/uninstall'

describe('plausibleInstallDate', () => {
  test('keeps a real creation time', () => {
    const date = new Date('2026-11-09T10:00:00Z')
    expect(plausibleInstallDate(date)).toBe(date)
  })

  test('drops the DOS epoch a zip-extracted bundle carries', () => {
    expect(plausibleInstallDate(new Date('1980-01-01T00:00:00Z'))).toBeNull()
    expect(plausibleInstallDate(new Date('1979-12-31T16:00:00-08:00'))).toBeNull()
  })

  test('drops missing and invalid dates', () => {
    expect(plausibleInstallDate(null)).toBeNull()
    expect(plausibleInstallDate(undefined)).toBeNull()
    expect(plausibleInstallDate(new Date(Number.NaN))).toBeNull()
  })
})
