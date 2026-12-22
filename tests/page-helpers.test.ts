import { describe, expect, it } from 'bun:test'
import { extraCopyBytes } from '../resources/lib/duplicate-totals'
import { aboutSize, filterNote, formatMeasured, formatSize, homePath, newRunId, postJson } from '../resources/lib/page-helpers'

const answering = (body: BodyInit, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch

describe('postJson', () => {
  it('rejects with the reason the server gave', async () => {
    const request = answering(JSON.stringify({ error: 'This path contains a protected item' }), 403)
    await expect(postJson('/api/x', {}, { request })).rejects.toThrow('This path contains a protected item')
  })

  it('names the status when the answer has no reason in it', async () => {
    await expect(postJson('/api/x', {}, { request: answering('<html>', 502) })).rejects.toThrow('HTTP 502')
  })

  it('does not pass an unreadable answer off as a result', async () => {
    await expect(postJson('/api/x', {}, { request: answering('<html>') })).rejects.toThrow('could not read')
  })
})

it('writes sizes the way the screens always have', () => {
  expect([0, 999, 1500, 2.5e6, 1.25e9, 3e12].map(bytes => formatSize(bytes))).toEqual(['0 B', '999 B', '1.5 KB', '2.5 MB', '1.3 GB', '3.0 TB'])
  expect(formatSize(1.25e9, 2)).toBe('1.25 GB')
})

it('never calls an unmeasured folder empty', () => {
  expect(formatMeasured(0, true)).toBe('0 B')
  expect(formatMeasured(0, false)).toBe('Not measured')
  expect(formatMeasured(2e9, false)).toBe('Over 2.0 GB')
  expect(aboutSize(0, false)).toBe('an unmeasured amount')
})

it('shortens only paths under a home folder', () => {
  expect(homePath('/Users/someone/Library/Caches')).toBe('~/Library/Caches')
  expect(homePath('/Users/someone')).toBe('~')
  expect(homePath('/Library/Caches')).toBe('/Library/Caches')
})

it('says how many selected rows the filter hides', () => {
  expect(filterNote(['a', 'b'], ['a', 'b', 'c'])).toBe('')
  expect(filterNote(['a'], [])).toBe(' It is hidden by the current filter.')
  expect(filterNote(['a', 'b', 'c'], ['a'])).toBe(' 2 of these are hidden by the current filter.')
})

it('makes run ids the server accepts, with or without a secure origin', () => {
  const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  const ids = [newRunId()]
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true })
    ids.push(newRunId(), newRunId())
  }
  finally { Object.defineProperty(globalThis, 'crypto', crypto) }
  expect(new Set(ids).size).toBe(3)
  for (const id of ids) expect(id).toMatch(/^[\w-]{8,64}$/)
})

it('counts what deleting the extra copies can give back, not their size', () => {
  const files = [{ keep: true, sizeBytes: 100, freeableBytes: 90 }, { sizeBytes: 100, freeableBytes: 5 }, { sizeBytes: 100 }]
  expect(extraCopyBytes(files)).toBe(105)
  expect(extraCopyBytes([{ keep: true }, {}], 40)).toBe(40)
})
