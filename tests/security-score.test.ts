import { describe, expect, it } from 'bun:test'
import { parseHostAuditJson } from '../app/Support/Protection/engines'

describe('the Mac security score', () => {
  it('is never perfect because the engine left it out', () => {
    expect(parseHostAuditJson('{"label":"good","findings":[]}', null, 1)).toBeNull()
    expect(parseHostAuditJson('{"score":40,"findings":[]}', null, 1)?.score).toBe(40)
  })
})
