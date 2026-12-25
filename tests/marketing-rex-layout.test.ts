/**
 * Regression contract for the SystemCleaner marketing home page:
 * server-side TS/CLI/diff syntax highlighting, synchronized native macOS app
 * window and Menu Bar Monitor hero scenes, 6-screen real app tour, zero-JS
 * interactive controls, reduced-motion guardrails, scroll-nav safety, verified
 * F7 icons, and zero em-dash / en-dash copy across all home sections.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import f7 from '@iconify-json/f7/icons.json'
import { renderTemplate } from '@stacksjs/stx'
import { escapeHtml, highlight, highlightCli, highlightDiff } from '../app/Support/Marketing/highlight'
import { PLATFORM_BUILDS, SYSTEM_REQUIREMENT } from '../app/Support/Marketing/distribution'
import {
  appTourScreens,
  audiencePanels,
  cliBonusCommands,
  corePillars,
  heroScene,
  homeFaqs,
  homeStats,
  longTailTargets,
  safetyProofs,
  walkthroughSteps,
  workflowHighlights,
} from '../app/Support/Marketing/home'
import { marketingBootScript } from '../app/Support/Marketing/theme'

const root = join(import.meta.dir, '..')
const homeTemplate = readFileSync(join(root, 'resources/views/index.stx'), 'utf8')
const homeCss = readFileSync(join(root, 'public/assets/styles/home.css'), 'utf8')
const iconSet = new Set(Object.keys(f7.icons as Record<string, unknown>))

describe('CLI, TypeScript, and diff syntax highlighting', () => {
  test('highlightCli escapes HTML and preserves inter-tag spaces', () => {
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

describe('Mac-app-first home scene data and template contracts', () => {
  test('defines synchronized hero window, 6 real app tour screenshots, 5 audiences, 3 workflows, 6 walkthrough steps, and 8 pillars', () => {
    expect(heroScene.sidebar).toHaveLength(6)
    expect(heroScene.scanRows.length).toBeGreaterThanOrEqual(4)
    expect(heroScene.scanRows.some(row => row.kind === 'locked')).toBe(true)
    expect(heroScene.menubarEvents.length).toBeGreaterThanOrEqual(4)
    expect(appTourScreens).toHaveLength(6)
    for (const screen of appTourScreens)
      expect(existsSync(join(root, 'public', screen.image))).toBe(true)
    expect(homeStats).toHaveLength(4)
    expect(safetyProofs).toHaveLength(5)
    expect(audiencePanels).toHaveLength(5)
    expect(workflowHighlights).toHaveLength(3)
    expect(walkthroughSteps).toHaveLength(6)
    expect(cliBonusCommands.length).toBeGreaterThanOrEqual(4)
    expect(corePillars).toHaveLength(8)
    expect(homeFaqs.length).toBeGreaterThanOrEqual(5)
  })

  test('references only Framework7 icons that ship in @iconify-json/f7', () => {
    const iconMatches = [
      ...homeTemplate.matchAll(/i-f7-([a-z0-9-]+)/g),
      ...JSON.stringify({ heroScene, safetyProofs, audiencePanels, walkthroughSteps, longTailTargets, corePillars }).matchAll(/i-f7-([a-z0-9-]+)/g),
    ].map(match => match[1])

    const missing = [...new Set(iconMatches)].filter(name => !iconSet.has(name))
    expect(missing).toEqual([])
  })

  test('contains zero em-dashes or en-dashes in user-visible home copy and template', () => {
    const visibleStrings = [
      heroScene.device,
      heroScene.systemMeta,
      heroScene.totalReclaimable,
      ...heroScene.sidebar.map(item => item.label),
      ...heroScene.scanRows.flatMap(row => [row.title, row.detail, row.size, row.status]),
      ...heroScene.menubarEvents.flatMap(event => [event.label, event.detail]),
      ...appTourScreens.flatMap(screen => [screen.label, screen.headline, screen.caption, screen.badge, screen.linkLabel]),
      ...homeStats.flatMap(stat => [stat.value, stat.label]),
      ...safetyProofs.flatMap(proof => [proof.title, proof.body, proof.tag]),
      ...audiencePanels.flatMap(panel => [panel.name, panel.shortName, panel.headline, panel.summary, panel.metric, ...panel.items]),
      ...workflowHighlights.flatMap(card => [card.title, card.body, card.badge, card.linkLabel]),
      ...walkthroughSteps.flatMap(step => [step.title, step.summary, step.windowTitle, step.windowBadge, step.footerNote, ...step.rows.flatMap(row => [row.label, row.sub, row.meta])]),
      ...cliBonusCommands.flatMap(cmd => [cmd.name, cmd.note]),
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
    expect(homeTemplate).toContain('name="app-tour-tab"')
    expect(homeTemplate).toContain('name="target-tab"')
    expect(homeTemplate).toContain('name="dx-step"')
    expect(homeTemplate).toContain('name="home-faq"')

    expect(homeCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(homeCss).toContain('.term-line')
    expect(homeCss).toContain('animation-play-state: paused')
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

  test('renders index.stx cleanly with native Mac hero, structured data, and #download', async () => {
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
    expect(html).toContain('/images/showcase/overview.jpg')
    expect(SYSTEM_REQUIREMENT).toContain('Apple silicon')
    expect(SYSTEM_REQUIREMENT).toContain('Windows')
    expect(PLATFORM_BUILDS.map(b => b.id)).toEqual(['macos', 'windows', 'linux'])
  })

  test('renders marketing /features and /privacy subpages cleanly without em-dashes', async () => {
    const opts = {
      options: {
        layoutsDir: resolve('resources/layouts'),
        componentsDir: resolve('resources/components'),
      },
    }
    const [featuresHtml, privacyHtml] = await Promise.all([
      renderTemplate(resolve('resources/views/features/index.stx'), opts),
      renderTemplate(resolve('resources/views/privacy.stx'), opts),
    ])

    expect(featuresHtml).toContain('id="download"')
    expect(featuresHtml).toContain('Windows and Linux builds')
    expect(privacyHtml).toContain('Startup folders on Windows')
    expect(privacyHtml).toContain('id="download"')
    expect(featuresHtml).not.toMatch(/[\u2013\u2014]/)
    expect(privacyHtml).not.toMatch(/[\u2013\u2014]/)
  })
})
