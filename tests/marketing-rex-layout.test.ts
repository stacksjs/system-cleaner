/**
 * Regression contract for the Rex-style SystemCleaner marketing home page:
 * server-side TS/CLI/diff syntax highlighting, synchronized hero desktop and
 * menu bar scenes, zero-JS interactive controls, reduced-motion guardrails,
 * scroll-nav IntersectionObserver safety, verified F7 icon names, and zero
 * em-dash / en-dash copy across all home sections.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import f7 from '@iconify-json/f7/icons.json'
import { renderTemplate } from '@stacksjs/stx'
import { escapeHtml, highlight, highlightCli, highlightDiff } from '../app/Support/Marketing/highlight'
import {
  cliPrimitives,
  corePillars,
  heroScene,
  homeCodeTabs,
  homeFaqs,
  homeStats,
  longTailTargets,
  safetyProofs,
  sectionTargets,
  workflowHighlights,
} from '../app/Support/Marketing/home'
import { marketingBootScript } from '../app/Support/Marketing/theme'

const root = join(import.meta.dir, '..')
const homeTemplate = readFileSync(join(root, 'resources/views/index.stx'), 'utf8')
const homeCss = readFileSync(join(root, 'public/assets/styles/home.css'), 'utf8')
const iconSet = new Set(Object.keys(f7.icons as Record<string, unknown>))

describe('CLI, TypeScript, and diff syntax highlighting', () => {
  test('highlightCli escapes HTML and wraps binaries, subcommands, flags, and operators', () => {
    const html = highlightCli('system-cleaner clean --dry-run && system-cleaner startup')

    expect(html).toContain('<span class="tok-cmd">system-cleaner</span>&#32;<span class="tok-fn">clean</span>&#32;<span class="tok-flag">--dry-run</span>')
    expect(html).toContain('<span class="tok-op">&amp;&amp;</span>')
    expect(html).toContain('<span class="tok-fn">startup</span>')
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  test('highlight preserves strings and comments ahead of keywords', () => {
    const html = highlight('const note = "return false" // import check')

    expect(html).toContain('<span class="tok-key">const</span>')
    expect(html).toContain('<span class="tok-str">"return false"</span>')
    expect(html).toContain('<span class="tok-com">// import check</span>')
  })

  test('highlightDiff renders line numbers, +/- markers, and highlighted code inside rows', () => {
    const html = highlightDiff([
      { line: 41, kind: 'ctx', code: 'if (refusesDeletion(target)) {' },
      { line: 42, kind: 'del', code: '  return remove(target)' },
      { line: 43, kind: 'add', code: '  skipped.push({ path: target })' },
    ])

    expect(html).toContain('diff-row--ctx')
    expect(html).toContain('diff-row--del')
    expect(html).toContain('diff-row--add')
    expect(html).toContain('<span class="diff-num">42</span><span class="diff-sign">-</span>')
    expect(html).toContain('<span class="diff-num">43</span><span class="diff-sign">+</span>')
    expect(html).toContain('<span class="tok-key">return</span>&#32;<span class="tok-fn">remove</span>')
  })
})

describe('Rex-style home scene data and template contracts', () => {
  test('defines synchronized hero events, code tabs, targets, 3 workflows, 6 CLI steps, and 8 pillars', () => {
    expect(heroScene.scanEvents.some(event => event.kind === 'prompt')).toBe(true)
    expect(heroScene.scanEvents.some(event => event.kind === 'diff' && (event.diff?.length ?? 0) > 0)).toBe(true)
    expect(heroScene.diskPane.length).toBeGreaterThanOrEqual(4)
    expect(heroScene.guardPane.length).toBeGreaterThanOrEqual(3)
    expect(heroScene.menubarEvents.length).toBeGreaterThanOrEqual(4)
    expect(homeCodeTabs).toHaveLength(5)
    expect(homeStats).toHaveLength(4)
    expect(safetyProofs).toHaveLength(5)
    expect(sectionTargets).toHaveLength(5)
    expect(workflowHighlights).toHaveLength(3)
    expect(cliPrimitives).toHaveLength(6)
    expect(corePillars).toHaveLength(8)
    expect(homeFaqs.length).toBeGreaterThanOrEqual(5)
  })

  test('references only Framework7 icons that ship in @iconify-json/f7', () => {
    const iconMatches = [
      ...homeTemplate.matchAll(/i-f7-([a-z0-9-]+)/g),
      ...JSON.stringify({ heroScene, safetyProofs, sectionTargets, longTailTargets, corePillars }).matchAll(/i-f7-([a-z0-9-]+)/g),
    ].map(match => match[1])

    const missing = [...new Set(iconMatches)].filter(name => !iconSet.has(name))
    expect(missing).toEqual([])
  })

  test('contains zero em-dashes or en-dashes in user-visible home copy and template', () => {
    const visibleStrings = [
      heroScene.workspace,
      heroScene.meta,
      ...heroScene.scanEvents.flatMap(event => [event.text ?? '', event.label ?? '', event.detail ?? '']),
      ...heroScene.diskPane.map(line => line.text),
      ...heroScene.guardPane.map(line => line.text),
      ...heroScene.menubarEvents.flatMap(event => [event.label, event.detail]),
      ...homeCodeTabs.flatMap(tab => [tab.label, tab.file, tab.code]),
      ...homeStats.flatMap(stat => [stat.value, stat.label]),
      ...safetyProofs.flatMap(proof => [proof.title, proof.body, proof.tag]),
      ...sectionTargets.flatMap(target => [target.name, target.surfaceTitle, target.surfaceBadge, target.note, target.surfaceOutput, target.command, target.secondCommand]),
      ...workflowHighlights.flatMap(card => [card.title, card.body, card.command]),
      ...cliPrimitives.flatMap(step => [step.title, step.command, step.paneTitle, ...step.lines.map(line => `${line.text} ${line.meta ?? ''}`)]),
      ...longTailTargets.map(item => item.label),
      ...corePillars.flatMap(pillar => [pillar.title, pillar.text]),
      ...homeFaqs.flatMap(faq => [faq.question, faq.answer, faq.link?.label ?? '']),
      homeTemplate,
    ].join('\n')

    expect(visibleStrings).not.toMatch(/[\u2013\u2014]/)
  })

  test('keeps index.stx free of client script tags and template .slug reads', () => {
    const templateBody = homeTemplate.replace(/<script server>[\s\S]*?<\/script>/, '')

    expect(templateBody).not.toMatch(/<script\b/i)
    expect(templateBody).not.toMatch(/\{\{[^}]*\.slug[^}]*\}\}/)
  })

  test('wires zero-JS interactive controls and reduced-motion guardrails', () => {
    expect(homeTemplate).toContain("@section('home-bento', 'true')")
    expect(homeTemplate).toContain('id="hero-pause"')
    expect(homeTemplate).toContain('name="code-tab"')
    expect(homeTemplate).toContain('name="target-tab"')
    expect(homeTemplate).toContain('name="dx-step"')
    expect(homeTemplate).toContain('name="home-faq"')

    expect(homeCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(homeCss).toContain('.term-type')
    expect(homeCss).toContain('.term-line')
    expect(homeCss).toContain('animation-play-state: paused')
    expect(homeCss).toContain('.diff-row--add')
    expect(homeCss).toContain('.tok-cmd')
  })

  test('marketingBootScript toggles home nav via IntersectionObserver and resolves ?theme=', () => {
    const body = marketingBootScript.slice('<script>'.length, -'</script>'.length)
    const attributes: Record<string, string> = {}
    const classes = new Set<string>()
    let observerCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined
    const heroNode = { nodeName: 'SECTION' }

    class MockIntersectionObserver {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        observerCallback = cb
      }

      observe(target: unknown): void {
        expect(target).toBe(heroNode)
      }

      disconnect(): void {}
    }

    const doc = {
      readyState: 'complete',
      body: {
        getAttribute: (name: string) => (name === 'data-home-bento' ? 'true' : null),
        setAttribute: () => {},
      },
      documentElement: {
        setAttribute: (name: string, value: string) => { attributes[name] = value },
        getAttribute: (name: string) => attributes[name] ?? null,
        removeAttribute: (name: string) => { delete attributes[name] },
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) classes.add(name)
            else classes.delete(name)
            return Boolean(force)
          },
        },
      },
      querySelector: (selector: string) => (selector === '.home-hero' ? heroNode : null),
      querySelectorAll: () => [],
      addEventListener: () => {},
    }

    const win: Record<string, unknown> = { addEventListener: () => {} }

    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'location', 'localStorage', 'matchMedia', 'IntersectionObserver', body)(
      win,
      doc,
      { search: '?theme=dark' },
      { getItem: () => null, setItem: () => {} },
      () => ({ matches: false }),
      MockIntersectionObserver,
    )

    expect(attributes['data-theme']).toBe('dark')
    expect(attributes['data-color-mode']).toBe('dark')
    expect(classes.has('dark')).toBe(true)
    expect(attributes['data-home-nav']).toBe('ready')
    expect(attributes['data-home-nav-visible']).toBe('false')

    observerCallback?.([{ isIntersecting: false }])
    expect(attributes['data-home-nav-visible']).toBe('true')

    observerCallback?.([{ isIntersecting: true }])
    expect(attributes['data-home-nav-visible']).toBe('false')
  })

  test('renders index.stx cleanly with home bento marker, structured data, and #download', async () => {
    const html = await renderTemplate(resolve('resources/views/index.stx'), {
      options: {
        layoutsDir: resolve('resources/layouts'),
        componentsDir: resolve('resources/components'),
      },
    })

    expect(html).toContain('data-home-bento="true"')
    expect(html).toContain('application/ld+json')
    expect(html).toContain('"@type":"FAQPage"')
    expect(html).toContain('"@type":"SoftwareApplication"')
    expect(html).toContain('id="download"')
    expect(html).toContain('id="hero-pause"')
    expect(html).toContain('Menu Bar Monitor')
  })
})
