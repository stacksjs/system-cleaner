import type { CleanResult, CleanTarget } from '@system-cleaner/clean'
import { expect, it } from 'bun:test'
import { failedCleans, knownCategory } from '../src/commands/clean'

const target = (id: string, requiresSudo = false) => ({ id, requiresSudo }) as CleanTarget
const result = (targetId: string, success: boolean) => ({ targetId, success }) as CleanResult

it('refuses a category that does not exist, and names the ones that do', () => {
  expect(knownCategory('browser')).toBe('browser')
  expect(() => knownCategory('browsers')).toThrow(/Unknown category: browsers.*browser/)
})

it('counts what could not be cleaned, but not what only sudo can clean', () => {
  const targets = [target('ok'), target('bad'), target('root', true)]
  const results = [result('ok', true), result('bad', false), result('root', false)]
  expect(failedCleans(results, targets).map(r => r.targetId)).toEqual(['bad'])
})
