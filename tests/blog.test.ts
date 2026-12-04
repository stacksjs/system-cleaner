import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { renderBlogFeed } from '@stacksjs/actions/blog'
import { loadPost, loadPosts } from '@stacksjs/cms/blog'
import blogConfig from '../config/blog'
import { tsCloud } from '../config/cloud'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

async function feed(path: string): Promise<Response> {
  const response = await renderBlogFeed(new Request(`https://systemcleaner.app${path}`))
  if (!response) throw new Error(`renderBlogFeed did not answer ${path}`)
  return response
}

test('the launch post is published from content/blog', () => {
  expect(blogConfig.url).toBe('https://systemcleaner.app')
  expect(blogConfig.title).toBe('SystemCleaner Blog')

  expect(loadPosts().some(post => post.slug === 'introducing-system-cleaner')).toBe(true)

  const launchPost = loadPost('introducing-system-cleaner')
  expect(launchPost?.title).toBe('SystemCleaner 1.0: Opening up our Mac cleaner')
  expect(launchPost?.date).toBe('2026-12-03')
  expect(launchPost?.featured).toBe(true)
  expect(launchPost?.body).toContain('CleanMyMac')
  expect(launchPost?.body).toContain('Zig')
  expect(launchPost?.body).not.toContain('—')
})

test('the blog is stx pages on the main site, not a separate BunPress build', () => {
  // blog.stx existing is what makes the views server answer the feeds and
  // leave /blog and /blog/{slug} to stx.
  expect(existsSync(new URL('../resources/views/blog.stx', import.meta.url))).toBe(true)
  expect(existsSync(new URL('../resources/views/blog/[slug].stx', import.meta.url))).toBe(true)
  expect(read('resources/views/blog.stx')).toContain('@extends(\'layouts/marketing\')')
  expect(read('resources/views/blog/[slug].stx')).toContain('notFound()')
  expect(tsCloud.sites?.blog).toBeUndefined()
  expect(existsSync(new URL('../scripts/build-blog.ts', import.meta.url))).toBe(false)
})

test('the views server publishes full-content RSS, JSON Feed and a blog sitemap', async () => {
  const rss = await feed('/blog/feed.xml')
  expect(rss.headers.get('content-type')).toContain('application/rss+xml')
  const rssXml = await rss.text()
  expect(rssXml).toContain('<title>SystemCleaner Blog</title>')
  expect(rssXml).toContain('https://systemcleaner.app/blog/introducing-system-cleaner')
  expect(rssXml).toContain('<category>macOS</category>')
  expect(rssXml).toContain('<content:encoded><![CDATA[')

  const json = await (await feed('/blog/feed.json')).json() as any
  expect(json.version).toBe('https://jsonfeed.org/version/1.1')
  expect(json.feed_url).toBe('https://systemcleaner.app/blog/feed.json')
  expect(json.items[0].tags).toContain('macOS')
  expect(json.items[0].content_html).toContain('CleanMyMac')

  const sitemap = await (await feed('/blog/sitemap.xml')).text()
  expect(sitemap).toContain('https://systemcleaner.app/blog/introducing-system-cleaner')
})

test('the marketing site links to the blog, the latest post and the feeds', () => {
  expect(read('resources/components/MarketingNav.stx')).toContain('href="/blog"')
  expect(read('resources/components/MarketingFooter.stx')).toContain('href="/blog"')
  expect(read('resources/components/LatestPost.stx')).toContain('@stacksjs/cms/blog')
  expect(read('resources/views/index.stx')).toContain('<LatestPost />')
  const layout = read('resources/layouts/marketing.stx')
  expect(layout).toContain('href="/blog/feed.xml"')
  expect(layout).toContain('href="/blog/feed.json"')
})
