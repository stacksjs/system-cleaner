import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildBlog } from '@stacksjs/actions/blog'
import blogConfig from '../config/blog'

function htmlFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) found.push(...htmlFiles(full))
    else if (entry.endsWith('.html')) found.push(full)
  }
  return found
}

/**
 * Normalize the BunPress navbar so local and CI builds share the same
 * SystemCleaner brand mark and avoid docs-only search or duplicate theme toggles.
 */
function polishBlogHtml(outDir: string): void {
  const brand = '<a href="/" class="BPNavBarTitle" aria-label="SystemCleaner home"><img src="/images/systemcleaner-mark.svg" width="30" height="30" alt="" class="BPNavBarTitle-logo"><span class="BPNavBarTitle-text">SystemCleaner</span></a>'
  for (const file of htmlFiles(outDir)) {
    const source = readFileSync(file, 'utf8')
    const updated = source
      .replace(/<a href="\/" class="BPNavBarTitle">[\s\S]*?<\/a>/, brand)
      .replace(/<button class="BPNavBarSearch"[\s\S]*?<\/button>/, '')
      .replace(/<div class="BPSocialLinks">[\s\S]*?<\/div>\s*(?=<button class="BPNavToggle")/, '')
      .replace(/<!-- Search overlay -->[\s\S]*?<div class="BPSearch"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/, '')
    if (updated !== source) writeFileSync(file, updated, 'utf8')
  }
}

export async function buildSystemCleanerBlog(outDir = 'dist/blog'): Promise<void> {
  const baseUrl = blogConfig.url || 'https://system-cleaner.app'
  await buildBlog({ outDir, baseUrl })
  polishBlogHtml(outDir)
}

if (import.meta.main) {
  buildSystemCleanerBlog().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
