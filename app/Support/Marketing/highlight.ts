/**
 * Server-side syntax highlighter for SystemCleaner marketing code panels,
 * terminal commands, and unified safety-gate diffs.
 *
 * Escapes HTML before tokenizing so arbitrary input can never open a tag, and
 * matches comments and strings ahead of keywords so words inside prose strings
 * stay styled as strings.
 */

/** Escape only what can open a tag. Quotes stay literal so string tokens match. */
export function escapeHtml(code: string): string {
  return code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const KEYWORDS = [
  'import', 'export', 'default', 'from', 'as', 'const', 'let', 'var', 'return',
  'async', 'await', 'function', 'new', 'if', 'else', 'for', 'of', 'in', 'class',
  'interface', 'type', 'extends', 'implements', 'throw', 'try', 'catch', 'typeof',
]

const TOKEN = new RegExp([
  '(\\/\\/[^\\n]*|(?:^|\\n)[ \\t]*#[^\\n]*)',
  '(\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"|`(?:[^`\\\\]|\\\\.)*`)',
  `\\b(${KEYWORDS.join('|')})\\b`,
  '\\b(true|false|null|undefined)\\b',
  '\\b([A-Za-z_$][\\w$]*)(?=\\s*\\()',
  '\\b([A-Za-z_$][\\w$]*)(?=\\s*:)',
].join('|'), 'g')

export function highlight(code: string): string {
  return escapeHtml(code).replace(
    TOKEN,
    (match, comment, string, keyword, literal, call, prop) => {
      if (comment)
        return `<span class="tok-com">${comment}</span>`
      if (string)
        return `<span class="tok-str">${string}</span>`
      if (keyword)
        return `<span class="tok-key">${keyword}</span>`
      if (literal)
        return `<span class="tok-bool">${literal}</span>`
      if (call)
        return `<span class="tok-fn">${call}</span>`
      if (prop)
        return `<span class="tok-prop">${prop}</span>`
      return match
    },
  )
}

const CLI_SUBCOMMANDS = [
  'clean', 'scan', 'disk', 'purge', 'duplicates', 'large-files', 'uninstall',
  'leftovers', 'privacy', 'startup', 'optimize', 'monitor', 'snapshots',
  'installer', 'touchid', 'check', 'install',
]

const CLI_TOKEN = new RegExp([
  '(\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*")',
  '(https?:\\/\\/[^\\s]+)',
  '(&amp;&amp;|\\|\\||\\|)',
  '(--?[a-zA-Z0-9][a-zA-Z0-9-]*(?:=[^\\s]+)?)',
  '\\b(system-cleaner|pantry|panx|brew|bun|curl|bash|git|open)\\b',
  `\\b(${CLI_SUBCOMMANDS.join('|')})\\b`,
].join('|'), 'g')

function preserveInterTagSpaces(html: string): string {
  // STX's SSG minifier strips literal whitespace between adjacent tags
  // (`</span> <span`) outside `<pre>`. Emitting `&#32;` preserves real ASCII
  // spaces (`U+0020`) across minification without introducing `&nbsp;`.
  return html.replace(/<\/span>([ \t]+)<span\b/g, (_, ws: string) => `</span>${'&#32;'.repeat(ws.length)}<span`)
}

/**
 * Highlights SystemCleaner and shell CLI commands for interactive terminal blocks.
 * Escapes HTML before tokenizing so arbitrary command text stays safe.
 */
export function highlightCli(command: string): string {
  const highlighted = escapeHtml(command).replace(
    CLI_TOKEN,
    (match, string, url, op, flag, bin, subcmd) => {
      if (string)
        return `<span class="tok-str">${string}</span>`
      if (url)
        return `<span class="tok-str">${url}</span>`
      if (op)
        return `<span class="tok-op">${op}</span>`
      if (flag)
        return `<span class="tok-flag">${flag}</span>`
      if (bin)
        return `<span class="tok-cmd">${bin}</span>`
      if (subcmd)
        return `<span class="tok-fn">${subcmd}</span>`
      return match
    },
  )
  return preserveInterTagSpaces(highlighted)
}

export interface DiffLine {
  line: number
  kind: 'ctx' | 'add' | 'del'
  code: string
}

/**
 * Renders a unified diff hunk with monospace line numbers, +/- markers,
 * and syntax-highlighted TypeScript inside every row.
 */
export function highlightDiff(lines: DiffLine[]): string {
  return lines
    .map((entry) => {
      const sign = entry.kind === 'add' ? '+' : entry.kind === 'del' ? '-' : ' '
      return `<span class="diff-row diff-row--${entry.kind}"><span class="diff-num">${entry.line}</span><span class="diff-sign">${sign}</span><span class="diff-code">${preserveInterTagSpaces(highlight(entry.code))}</span></span>`
    })
    .join('\n')
}
