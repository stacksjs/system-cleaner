import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as path from 'node:path'
import { makeHome, runCli, write } from './_cli'

let home: string
let cleanup: () => void

beforeAll(() => {
  ({ home, cleanup } = makeHome())
  write(path.join(home, 'Stuff/movie.mp4'), Buffer.alloc(300_000, 1))
  write(path.join(home, 'Stuff/notes.txt'), Buffer.alloc(5_000, 1))
})
afterAll(() => cleanup())

describe('disk', () => {
  for (const [target, message] of [['nowhere', 'No such folder'], ['Stuff/notes.txt', 'Not a folder']]) {
    it(`fails on ${target} instead of measuring 0 B`, async () => {
      const { stdout, stderr, code } = await runCli(home, ['disk', target])
      expect(code).toBe(1)
      expect(stderr).toContain(message)
      expect(stdout).not.toContain('0 B')
    })
  }

  it('prints no icon class names', async () => {
    const { stdout, code } = await runCli(home, ['disk', 'Stuff', '--category'])
    expect(code).toBe(0)
    expect(stdout).toContain('Usage by file type')
    expect(stdout).not.toMatch(/\bi-[a-z0-9]+-/)
  })

  it('no command prints an icon field', async () => {
    const dir = path.join(import.meta.dir, '../src/commands')
    for await (const file of new Bun.Glob('*.ts').scan(dir))
      expect(await Bun.file(path.join(dir, file)).text(), file).not.toMatch(/\$\{[\w.]*\.icon\}/)
  })
})
