import { expect, it } from 'bun:test'

/**
 * "Recent cleanups" names each run by the source it was recorded under. A
 * source missing from the list is shown as its raw id, such as "uninstall".
 */
it('names every source a removal is recorded under', async () => {
  const script = await Bun.file('resources/scripts/hub-metrics.ts').text()
  const table = script.slice(script.indexOf('const SOURCE_LABELS'), script.indexOf('interface PanelResult'))
  const labelled = new Set([...table.matchAll(/^ {2}'([a-z-]+)':/gm)].map(match => match[1]))

  const recorded = new Set<string>()
  const app = [/recordRemoval\(\{\s*source: '([a-z-]+)'/g, /bulkDelete\([^)]*?, '([a-z-]+)'[,)]/g]
  const cli = [/\bsource: '([a-z-]+)'/g]
  for (const [folder, patterns] of [['routes', app], ['app/Support/Cleanup', app], ['packages/cli/src/commands', cli]] as const) {
    for await (const file of new Bun.Glob('*.ts').scan(folder)) {
      const source = await Bun.file(`${folder}/${file}`).text()
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern))
          recorded.add(match[1])
      }
    }
  }

  expect([...recorded]).toContain('uninstall')
  expect([...recorded]).toContain('installer')
  expect([...recorded].filter(source => !labelled.has(source))).toEqual([])
})
