import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { keepOneCopy } from '../app/Support/Cleanup/duplicate-guard'

let dir = ''
const at = (name: string) => path.join(dir, name)

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-dupes-'))
  for (const name of ['a', 'b', 'c']) fs.writeFileSync(at(name), 'same')
  fs.writeFileSync(at('edited'), 'different now')
  fs.symlinkSync(at('a'), at('link'))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('keepOneCopy', () => {
  it('allows extras while another copy stays', () => {
    expect(keepOneCopy([at('b'), at('c')], [[at('a'), at('b'), at('c')]])).toEqual({ allowed: [at('b'), at('c')], refused: [] })
  })

  it('refuses a group with every copy selected', () => {
    const outcome = keepOneCopy([at('a'), at('b')], [[at('a'), at('b')]])
    expect(outcome.allowed).toEqual([])
    expect(outcome.refused).toHaveLength(2)
  })

  it.each([['missing', 'gone'], ['changed since the scan', 'edited'], ['only a link to the file', 'link']])('does not count a copy that is %s', (_why, survivor) => {
    expect(keepOneCopy([at('a')], [[at('a'), at(survivor)]]).allowed).toEqual([])
  })

  it('refuses a file no group mentions', () => {
    expect(keepOneCopy([at('a')], [[at('b'), at('c')]]).allowed).toEqual([])
  })
})
