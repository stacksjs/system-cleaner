import { describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import * as path from 'node:path'
import f7 from '@iconify-json/f7/icons.json'
import { renderTemplate } from '@stacksjs/stx'
import { FEATURES, featureBySlug } from '../app/Support/Marketing/catalog'
import { DOWNLOAD_URL, MAC_APP_STORE_URL, SOURCE_URL, SYSTEM_REQUIREMENT } from '../app/Support/Marketing/distribution'
import { USE_CASES, useCaseBySlug } from '../app/Support/Marketing/use-cases'

const iconExists = (name: string) => Boolean((f7.icons as Record<string, unknown>)[name])

describe('feature catalog', () => {
  it('has unique slugs', () => {
    const slugs = FEATURES.map(feature => feature.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('resolves every slug through featureBySlug', () => {
    for (const feature of FEATURES)
      expect(featureBySlug(feature.slug)?.name).toBe(feature.name)
  })

  it('names only Framework7 glyphs that ship in the installed collection', () => {
    const missing = FEATURES.filter(feature => !iconExists(feature.icon)).map(f => f.icon)
    expect(missing).toEqual([])
  })

  // A slug with no view is a 404 the moment the mega menu links to it.
  it('has a rendered page for every slug', async () => {
    for (const feature of FEATURES) {
      const view = Bun.file(`resources/views/features/${feature.slug}.stx`)
      expect(await view.exists()).toBe(true)
    }
  })

  it('keeps summaries short enough for the mega menu', () => {
    for (const feature of FEATURES)
      expect(feature.summary.length).toBeLessThanOrEqual(120)
  })
})

describe('use case catalog', () => {
  it('has unique slugs', () => {
    const slugs = USE_CASES.map(useCase => useCase.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('resolves every slug through useCaseBySlug', () => {
    for (const useCase of USE_CASES)
      expect(useCaseBySlug(useCase.slug)?.name).toBe(useCase.name)
  })

  it('names only Framework7 glyphs that ship in the installed collection', () => {
    const missing = USE_CASES.filter(useCase => !iconExists(useCase.icon)).map(u => u.icon)
    expect(missing).toEqual([])
  })

  it('has a rendered page for every slug', async () => {
    for (const useCase of USE_CASES) {
      const view = Bun.file(`resources/views/use-cases/${useCase.slug}.stx`)
      expect(await view.exists()).toBe(true)
    }
  })

  // The detail page drops unresolvable feature slugs silently, so a typo would
  // quietly shrink the cross-link list instead of failing.
  it('cross-links only real features', () => {
    for (const useCase of USE_CASES) {
      const unresolved = useCase.features.filter(slug => !featureBySlug(slug))
      expect(unresolved).toEqual([])
    }
  })

  it('gives every use case at least one reclaim group with items', () => {
    for (const useCase of USE_CASES) {
      expect(useCase.reclaims.length).toBeGreaterThan(0)
      for (const group of useCase.reclaims)
        expect(group.items.length).toBeGreaterThan(0)
    }
  })

  it('gives every use case a numbered workflow', () => {
    for (const useCase of USE_CASES)
      expect(useCase.workflow.length).toBeGreaterThan(0)
  })
})

describe('distribution links', () => {
  it('points every action at an absolute https URL', () => {
    for (const url of [DOWNLOAD_URL, SOURCE_URL])
      expect(url.startsWith('https://')).toBe(true)
  })

  it('links the App Store only to a real listing', () => {
    // Empty hides every store button; anything else must be a product page,
    // not a search that may find nothing.
    if (MAC_APP_STORE_URL)
      expect(MAC_APP_STORE_URL).toMatch(/^https:\/\/apps\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[\w-]+\/)?id\d+/)
  })

  it('states the requirement the release actually ships', () => {
    // scripts/build-binaries.ts can only produce an Apple silicon build, so
    // the site must not promise Intel.
    expect(SYSTEM_REQUIREMENT).toContain('Apple silicon')
    expect(SYSTEM_REQUIREMENT.toLowerCase()).not.toContain('intel')
  })
})

describe('rendered pages', () => {
  const render = (view: string) => renderTemplate(path.resolve(`resources/views/${view}.stx`), {
    options: { layoutsDir: path.resolve('resources/layouts'), componentsDir: path.resolve('resources/components') },
  })
  const property = (html: string, name: string) =>
    [...html.matchAll(new RegExp(`<meta[^>]+property="${name}"[^>]+content="([^"]*)"`, 'g'))].map(match => match[1])

  it('gives every page one link preview, with a picture that exists', async () => {
    for (const [view, url] of [['index', '/'], ['features/quick-clean', '/features/quick-clean']]) {
      const html = await render(view)
      expect(property(html, 'og:title')).toHaveLength(1)
      expect(property(html, 'og:url')).toEqual([`https://systemcleaner.app${url}`])
      const images = property(html, 'og:image')
      expect(images).toHaveLength(1)
      expect(existsSync(`public${new URL(images[0]).pathname}`)).toBe(true)
    }
  })

  it('has the place the app layout sends people to download from', async () => {
    const target = (await Bun.file('resources/layouts/app.stx').text()).match(/href='\/#([\w-]+)'/)?.[1]
    expect(target).toBeTruthy()
    expect((await render('index')).includes(`id="${target}"`)).toBe(true)
  })
})
