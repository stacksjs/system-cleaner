import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPost, loadPosts } from '@stacksjs/cms/blog'
import blogConfig from '../config/blog'
import { tsCloud } from '../config/cloud'
import { buildSystemCleanerBlog } from '../scripts/build-blog'

test('SystemCleaner blog builds via native Stacks BunPress pipeline with clean navbar, launch post, RSS, and sitemap', async () => {
  expect(blogConfig.url).toBe('https://system-cleaner.app')
  expect(blogConfig.title).toBe('SystemCleaner Blog')
  expect(tsCloud.sites?.blog?.path).toBe('/blog')
  expect(tsCloud.sites?.blog?.root).toBe('dist/blog')

  const posts = loadPosts()
  expect(posts.some(post => post.slug === 'introducing-system-cleaner')).toBe(true)

  const launchPost = loadPost('introducing-system-cleaner')
  expect(launchPost?.title).toBe('SystemCleaner 1.0: Opening up our Mac cleaner')
  expect(launchPost?.date).toBe('2026-12-03')
  expect(launchPost?.featured).toBe(true)
  expect(launchPost?.body).toContain('CleanMyMac')
  expect(launchPost?.body).toContain('Zig')
  expect(launchPost?.body).toContain('Rust')
  expect(launchPost?.body).toContain('PHP')
  expect(launchPost?.body).not.toContain('—')

  const outDir = mkdtempSync(join(tmpdir(), 'system-cleaner-blog-test-'))
  try {
    await buildSystemCleanerBlog(outDir)

    const indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8')
    const indexBody = indexHtml.slice(indexHtml.indexOf('<body'))
    expect(indexBody.match(/SystemCleaner Blog/g)?.length).toBe(1)
    expect(indexBody).toContain('<span class="BPNavBarTitle-text">SystemCleaner</span>')
    expect(indexBody).not.toContain('<button class="BPNavBarSearch"')
    expect(indexBody).toContain('/blog/introducing-system-cleaner')

    const postHtml = readFileSync(join(outDir, 'introducing-system-cleaner', 'index.html'), 'utf8')
    const postBody = postHtml.slice(postHtml.indexOf('<body'))
    expect(postBody).toContain('<span class="BPNavBarTitle-text">SystemCleaner</span>')
    expect(postBody).toContain('<h1>SystemCleaner 1.0: Opening up our Mac cleaner</h1>')
    expect(postBody).toContain('CleanMyMac')
    expect(postBody).toContain('v1.2.0')
    expect(postBody).toContain('/images/showcase/overview.jpg')

    const feedXml = readFileSync(join(outDir, 'feed.xml'), 'utf8')
    expect(feedXml).toContain('<title>SystemCleaner Blog</title>')
    expect(feedXml).toContain('https://system-cleaner.app/blog/introducing-system-cleaner')
    expect(feedXml).toContain('<category>macOS</category>')
    expect(feedXml).toContain('<content:encoded><![CDATA[')
    expect(feedXml).toContain('https://system-cleaner.app/images/showcase/overview.jpg')

    const feedJson = JSON.parse(readFileSync(join(outDir, 'feed.json'), 'utf8'))
    expect(feedJson.version).toBe('https://jsonfeed.org/version/1.1')
    expect(feedJson.feed_url).toBe('https://system-cleaner.app/blog/feed.json')
    expect(feedJson.items[0].tags).toContain('macOS')
    expect(feedJson.items[0].image).toBe('https://system-cleaner.app/images/showcase/overview.jpg')
    expect(feedJson.items[0].content_html).toContain('CleanMyMac')

    expect(indexHtml).toContain('application/rss+xml')
    expect(indexHtml).toContain('application/feed+json')
    expect(postHtml).toContain('application/rss+xml')

    const sitemapXml = readFileSync(join(outDir, 'sitemap.xml'), 'utf8')
    expect(sitemapXml).toContain('https://system-cleaner.app/blog')
    expect(sitemapXml).toContain('https://system-cleaner.app/blog/introducing-system-cleaner')
  }
  finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})

test('SystemCleaner marketing site links to the blog, launch post, and RSS feed', () => {
  const nav = readFileSync(new URL('../resources/components/MarketingNav.stx', import.meta.url), 'utf8')
  const footer = readFileSync(new URL('../resources/components/MarketingFooter.stx', import.meta.url), 'utf8')
  const hero = readFileSync(new URL('../resources/components/MarketingHero.stx', import.meta.url), 'utf8')
  const layout = readFileSync(new URL('../resources/layouts/marketing.stx', import.meta.url), 'utf8')
  expect(nav).toContain('href="/blog"')
  expect(footer).toContain('href="/blog"')
  expect(hero).toContain('href="/blog/introducing-system-cleaner"')
  expect(layout).toContain('href="/blog/feed.xml"')
})
