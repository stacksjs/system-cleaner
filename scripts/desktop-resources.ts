import * as fs from 'node:fs'
import * as path from 'node:path'

/** Ship application pages and their assets, without the public marketing site. */
export async function stageDesktopWeb(source: string, destination: string): Promise<{ files: number, bytes: number }> {
  const files = [...new Bun.Glob('**/*').scanSync({ cwd: source, onlyFiles: true })]
    .map(file => file.split(path.sep).join('/'))
  // Keep app pages and lazy STX chunks, without sweeping in marketing-only
  // stylesheets, runtimes, or duplicate unhashed scripts that no app page links.
  const pending = files.filter(file =>
    file === 'app.html'
    || (file.startsWith('app/') && file.endsWith('.html'))
    || (file.startsWith('_stx/') && !file.startsWith('_stx/runtime.') && !file.startsWith('_stx/router.') && file.endsWith('.js')),
  )
  if (!pending.includes('app.html') || !pending.some(file => file.endsWith('large-files.html')))
    throw new Error(`No application pages in ${source}`)

  const included = new Set<string>()
  const origin = 'https://desktop.invalid'
  let bytes = 0
  fs.rmSync(destination, { recursive: true, force: true })

  function asset(reference: string, parent: string): void {
    const url = new URL(reference, `${origin}/${parent.split(path.sep).join('/')}`)
    if (url.origin !== origin || url.pathname.startsWith('/api/'))
      return
    const file = decodeURIComponent(url.pathname).replace(/^\//, '')
    const absolute = path.resolve(source, file)
    if (!absolute.startsWith(`${path.resolve(source)}${path.sep}`))
      throw new Error(`Asset escapes web root: ${reference}`)
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile())
      throw new Error(`${parent} references a missing asset: ${reference}`)
    pending.push(file)
  }

  while (pending.length) {
    const file = pending.pop()!
    if (included.has(file))
      continue
    included.add(file)
    const content = fs.readFileSync(path.join(source, file))
    const target = path.join(destination, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
    bytes += content.length

    if (file.endsWith('.html')) {
      await new HTMLRewriter()
        .on('script[src], link[rel="stylesheet"][href], link[rel="icon"][href], link[rel="preload"][href], img[src], source[src]', {
          element(element) {
            const reference = element.getAttribute('src') || element.getAttribute('href')
            if (reference)
              asset(reference, file)
          },
        })
        .transform(new Response(content)).text()
    }
    if (/\.(?:css|html)$/.test(file)) {
      for (const match of content.toString().matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/g)) {
        if (!match[1].startsWith('#') && !match[1].startsWith('data:'))
          asset(match[1], file)
      }
    }
  }

  // Merge duplicate per-page `_stx/css.*.css` bundles into one cached stylesheet.
  const generatedCssFiles = [...included].filter(file => /^_stx\/css\.[^/]+\.css$/.test(file)).sort()
  if (generatedCssFiles.length > 1) {
    const seenRules = new Set<string>()
    const mergedRules: string[] = []
    for (const cssFile of generatedCssFiles) {
      const cssPath = path.join(destination, cssFile)
      const text = fs.readFileSync(cssPath, 'utf8')
      for (const block of text.split(/\n{2,}/)) {
        const trimmed = block.trim()
        if (!trimmed || seenRules.has(trimmed))
          continue
        seenRules.add(trimmed)
        mergedRules.push(trimmed)
      }
      fs.rmSync(cssPath, { force: true })
      included.delete(cssFile)
    }
    const mergedFile = '_stx/generated.css'
    fs.writeFileSync(path.join(destination, mergedFile), `${mergedRules.join('\n\n')}\n`)
    included.add(mergedFile)
    for (const htmlFile of included) {
      if (!htmlFile.endsWith('.html'))
        continue
      const htmlPath = path.join(destination, htmlFile)
      const html = fs.readFileSync(htmlPath, 'utf8')
      let replaced = false
      const updated = html.replace(/<link\b[^>]*\bhref=["']\/_stx\/css\.[^"']+\.css["'][^>]*>/g, (tag) => {
        if (replaced)
          return ''
        replaced = true
        return tag.replace(/\/_stx\/css\.[^"']+\.css/, `/${mergedFile}`)
      })
      if (updated !== html)
        fs.writeFileSync(htmlPath, updated)
    }
  }

  bytes = 0
  for (const file of included)
    bytes += fs.statSync(path.join(destination, file)).size

  return { files: included.size, bytes }
}
