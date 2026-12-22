import { expect, it } from 'bun:test'
import process from 'node:process'
import { execFile } from '@system-cleaner/core'

/**
 * The agent takes its session secret out of the environment at start. A child
 * spawned without an explicit `env` still gets the one the process was started
 * with, secret included, so every spawn has to say what it passes on.
 */
it('does not hand a command what this process has deleted', async () => {
  const script = `
    delete process.env.SECRET_FOR_TEST
    const { execFile } = await import('@system-cleaner/core')
    console.log(JSON.stringify((await execFile(['/usr/bin/env'])).stdout.includes('SECRET_FOR_TEST')))`
  const result = await execFile([process.execPath, '-e', script], { env: { SECRET_FOR_TEST: 'yes' } })
  expect(result.stdout).toBe('false')
})

it('every direct spawn names its environment', async () => {
  const bare: string[] = []
  for (const folder of ['app', 'packages', 'routes']) {
    for await (const found of new Bun.Glob('**/*.ts').scan(folder)) {
      const file = found.replaceAll('\\', '/')
      if (file.includes('node_modules') || file.includes('test/')) continue
      const source = await Bun.file(`${folder}/${file}`).text()
      for (const match of source.matchAll(/(?<!`)Bun\.spawn(?:Sync)?\(/g)) {
        let depth = 0
        let end = match.index + match[0].length - 1
        do { depth += source[end] === '(' ? 1 : source[end] === ')' ? -1 : 0 } while (depth > 0 && ++end < source.length)
        if (!/\benv\b/.test(source.slice(match.index, end))) bare.push(`${folder}/${file}:${source.slice(0, match.index).split('\n').length}`)
      }
    }
  }
  expect(bare).toEqual([])
})
