import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import process from 'node:process'
import { groupAroundKeepers, renderImageThumbnail } from '../packages/disk/src/similar-images'

let dir = ''
beforeAll(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-similar-'))) })
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('similar images', () => {
  it('never offers a picture that does not match the one being kept', () => {
    // 0 matches 1 and 1 matches 2, but 0 and 2 are different pictures.
    const alike = (a: number, b: number) => Math.abs(a - b) <= 1
    const lowest = (among: number[]) => Math.min(...among)
    expect(groupAroundKeepers([0, 1, 2], lowest, alike)).toEqual([[0, 1]])
    expect(groupAroundKeepers([3, 2, 1, 0], lowest, alike)).toEqual([[0, 1], [2, 3]])
  })

  it.skipIf(process.platform !== 'darwin')('renders a thumbnail once for requests that arrive together', async () => {
    const source = path.join(dir, 'picture.png')
    fs.copyFileSync(path.join(import.meta.dir, '../artifacts/screenshots/final/light/home.png'), source)
    const [a, b] = await Promise.all([renderImageThumbnail(source), renderImageThumbnail(source)])
    expect(a).toEndWith('.jpg')
    expect(b).toBe(a)
    fs.rmSync(a!, { force: true })
  })
})
