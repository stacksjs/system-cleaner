#!/usr/bin/env bun
import process from 'node:process'
import { runCLI } from '../src/index'

// eslint-disable-next-line ts/no-top-level-await
const code = await runCLI()

// Only a failure is forced. A spinner that was running when a command threw
// keeps the process alive, while a successful run may still be writing a large
// JSON document that an exit would cut short.
if (code !== 0) {
  // eslint-disable-next-line ts/no-top-level-await
  await new Promise<void>(resolve => process.stdout.write('', () => resolve()))
  process.exit(code)
}
