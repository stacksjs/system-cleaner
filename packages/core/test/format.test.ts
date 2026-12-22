import { expect, it } from 'bun:test'
import { formatMeasured } from '../src/format'

it('never shows a folder it could not measure as empty', () => {
  expect(formatMeasured(0, false)).toBe('Not measured')
  expect(formatMeasured(2_000_000, false)).toBe('Over 2.0 MB')
  expect(formatMeasured(2_000_000, true)).toBe('2.0 MB')
  expect(formatMeasured(0, true)).toBe('0 B')
})
