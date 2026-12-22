#!/usr/bin/env bun
/* eslint-disable no-console */
/**
 * Download the `home-app` runtime the slim builds are packaged with.
 *
 *     bun scripts/fetch-home-app.ts home-app-linux-x64 /tmp/home-app
 *
 * It is published on home-lang/home, and has been removed from there once. The
 * CLI of an earlier release is that same file with the app's code on the end,
 * so when the original is gone it is taken from there instead.
 *
 * This does not decide whether the result is the right file. The workflows
 * compare it with a pinned checksum, whichever way it came.
 */
import { Buffer } from 'node:buffer'
import * as fs from 'node:fs'
import process from 'node:process'
import { inflateRawSync } from 'node:zlib'

const HOME_RELEASE = 'https://github.com/home-lang/home/releases/download/home-app-v0.3.6'
/** The last release built with that runtime while it could still be downloaded. */
const SHIPPED_RELEASE = 'https://github.com/stacksjs/system-cleaner/releases/download/v1.3.0'

/** `[u64 payload length][u32 crc32]["HOMEAPP1"]`, as `writeStandaloneHomeApp` appends it. */
const TRAILER_SIZE = 20
const TRAILER_MAGIC = 'HOMEAPP1'

/** The runtime underneath a compiled executable. */
export function runtimeOf(executable: Buffer): Buffer {
  const trailer = executable.length - TRAILER_SIZE
  if (trailer < 0 || executable.subarray(-TRAILER_MAGIC.length).toString('latin1') !== TRAILER_MAGIC)
    throw new Error('not an executable compiled with home-app')
  const payload = Number(executable.readBigUInt64LE(trailer))
  if (payload > trailer)
    throw new Error('the home-app trailer is damaged')
  return executable.subarray(0, trailer - payload)
}

/** The largest file in a zip, which in a CLI archive is the executable. */
export function largestZipEntry(zip: Buffer): Buffer {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0)
    throw new Error('not a zip archive')
  let largest = Buffer.alloc(0)
  let entry = zip.readUInt32LE(end + 16)
  for (let count = zip.readUInt16LE(end + 10); count > 0; count--) {
    const size = zip.readUInt32LE(entry + 20)
    const local = zip.readUInt32LE(entry + 42)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const stored = zip.subarray(start, start + size)
    const data = zip.readUInt16LE(entry + 10) === 0 ? stored : inflateRawSync(stored)
    if (data.length > largest.length) largest = Buffer.from(data)
    entry += 46 + zip.readUInt16LE(entry + 28) + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32)
  }
  return largest
}

async function download(url: string): Promise<Buffer | null> {
  const response = await fetch(url)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`could not download ${url}: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

async function fetchHomeApp(asset: string): Promise<Buffer> {
  const original = await download(`${HOME_RELEASE}/${asset}`)
  if (original) return original

  const archive = `system-cleaner-${asset.replace(/^home-app-|\.exe$/g, '')}.zip`
  console.warn(`${asset} is no longer on home-lang/home; taking it from ${archive} instead`)
  const shipped = await download(`${SHIPPED_RELEASE}/${archive}`)
  if (!shipped) throw new Error(`${asset} is not in ${SHIPPED_RELEASE} either`)
  return runtimeOf(largestZipEntry(shipped))
}

if (import.meta.main) {
  const [asset, outfile] = process.argv.slice(2)
  if (!asset || !outfile) {
    console.error('usage: bun scripts/fetch-home-app.ts <asset> <outfile>')
    process.exit(1)
  }
  fs.writeFileSync(outfile, await fetchHomeApp(asset))
}
