import { expect, it } from 'bun:test'
import { taskFinished } from '../src/maintenance'
import { hasSomethingToClean } from '../src/scanner'

it('a maintenance task stopped at its deadline did not succeed, whatever it printed', () => {
  expect(taskFinished({ ok: false, stdout: 'halfway', timedOut: true })).toBe(false)
  expect(taskFinished({ ok: false, stdout: 'found a bad file' })).toBe(true)
  expect(taskFinished({ ok: true, stdout: '' })).toBe(true)
  expect(taskFinished({ ok: false, stdout: '' })).toBe(false)
})

it('a folder too slow to size is still offered, an empty or missing one is not', () => {
  expect(hasSomethingToClean({ exists: true, sizeBytes: 0, unmeasured: true })).toBe(true)
  expect(hasSomethingToClean({ exists: true, sizeBytes: 5 })).toBe(true)
  expect(hasSomethingToClean({ exists: true, sizeBytes: 0 })).toBe(false)
  expect(hasSomethingToClean({ exists: false, sizeBytes: 0, unmeasured: true })).toBe(false)
})
