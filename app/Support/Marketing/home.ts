import type { DiffLine } from './highlight'
import { MARKETING_SECTIONS } from './catalog'
import { DOWNLOAD_URL, SOURCE_URL } from './distribution'

/**
 * Structured content and synchronized animation timelines for the SystemCleaner
 * Rex-style marketing landing page (`resources/views/index.stx`).
 *
 * Every CLI command, target category, safety guarantee, and source snippet here
 * maps directly to code in this repository. Keep user-visible copy free of
 * em-dashes and en-dashes.
 */

export interface HeroTab {
  label: string
  icon: string
  active?: boolean
}

export interface HeroScanEvent {
  kind: 'prompt' | 'tool' | 'result' | 'diff' | 'pass' | 'note'
  delayMs: number
  text?: string
  label?: string
  detail?: string
  diff?: DiffLine[]
}

export interface HeroPaneLine {
  kind: 'cmd' | 'ready' | 'url' | 'hmr' | 'ok' | 'dim'
  delayMs: number
  prefix?: string
  text: string
}

export interface HeroMenuBarEvent {
  kind: 'metric' | 'scan' | 'diff-mini' | 'pass' | 'live'
  delayMs: number
  label: string
  detail: string
}

export interface HeroScene {
  workspace: string
  meta: string
  tabs: HeroTab[]
  scanEvents: HeroScanEvent[]
  diskPane: HeroPaneLine[]
  guardPane: HeroPaneLine[]
  menubarEvents: HeroMenuBarEvent[]
}

export const heroScene: HeroScene = {
  workspace: 'MacBook Pro',
  meta: 'macOS 15 · Apple silicon',
  tabs: [
    { label: 'Quick Clean', icon: 'i-f7-sparkles', active: true },
    { label: 'AI Sessions', icon: 'i-f7-layers-alt-fill' },
    { label: 'Disk', icon: 'i-f7-chart-pie-fill' },
  ],
  scanEvents: [
    {
      kind: 'prompt',
      delayMs: 80,
      text: 'system-cleaner clean --dry-run',
    },
    {
      kind: 'tool',
      delayMs: 620,
      label: 'Scan',
      detail: '~/Library/Caches, DerivedData',
    },
    {
      kind: 'result',
      delayMs: 920,
      detail: '260+ explicit targets measured in 0.8s',
    },
    {
      kind: 'tool',
      delayMs: 1180,
      label: 'SafetyGate',
      detail: 'bulk-delete.ts',
    },
    {
      kind: 'diff',
      delayMs: 1440,
      diff: [
        { line: 41, kind: 'ctx', code: 'if (refusesDeletion(target)) {' },
        { line: 42, kind: 'del', code: '  return remove(target)' },
        { line: 43, kind: 'add', code: '  skipped.push({ path: target })' },
        { line: 44, kind: 'ctx', code: '}' },
      ],
    },
    {
      kind: 'tool',
      delayMs: 1860,
      label: 'AISessions',
      detail: 'Codex, Claude Code, Cursor',
    },
    {
      kind: 'pass',
      delayMs: 2180,
      detail: 'Active sessions kept · 14.2 GB safe',
    },
    {
      kind: 'note',
      delayMs: 2520,
      detail: 'Nothing removed until you review.',
    },
  ],
  diskPane: [
    { kind: 'cmd', delayMs: 240, prefix: '$', text: 'system-cleaner disk ~' },
    { kind: 'ready', delayMs: 760, text: '482.4 GB / 1 TB used' },
    { kind: 'url', delayMs: 1080, text: 'DerivedData    18.6 GB' },
    { kind: 'url', delayMs: 1320, text: 'AI Sessions    14.2 GB' },
    { kind: 'hmr', delayMs: 1660, text: 'node_modules    9.8 GB' },
    { kind: 'dim', delayMs: 2040, text: '0 bytes leave your Mac' },
  ],
  guardPane: [
    { kind: 'cmd', delayMs: 500, prefix: '$', text: 'system-cleaner purge --dry-run' },
    { kind: 'ok', delayMs: 1120, text: '12 build caches sized' },
    { kind: 'ok', delayMs: 1640, text: '.ssh, .env & git kept' },
    { kind: 'ok', delayMs: 2260, text: '42.6 GB reclaimable' },
  ],
  menubarEvents: [
    {
      kind: 'metric',
      delayMs: 300,
      label: 'Disk Health',
      detail: '517.6 GB free on Macintosh HD',
    },
    {
      kind: 'scan',
      delayMs: 940,
      label: 'Quick Clean',
      detail: '260+ targets scanned in 0.8s',
    },
    {
      kind: 'diff-mini',
      delayMs: 1460,
      label: 'Safety Gate',
      detail: '.ssh, .env & active sessions kept',
    },
    {
      kind: 'pass',
      delayMs: 2180,
      label: 'AI Sessions',
      detail: '14.2 GB old transcripts ready',
    },
    {
      kind: 'live',
      delayMs: 2640,
      label: 'Ready to Review',
      detail: '42.6 GB reclaimable locally',
    },
  ],
}

export interface HomeCodeTab {
  label: string
  file: string
  code: string
}

export const homeCodeTabs: HomeCodeTab[] = [
  {
    label: 'Safety',
    file: 'app/Support/Cleanup/bulk-delete.ts',
    code: `// Every screen and CLI command goes through one safety gate.
export async function deleteSelected(paths: string[], mode: DeleteMode): Promise<BulkDeleteOutcome> {
  const isProtected = await protectionCheck()
  const outcome: BulkDeleteOutcome = { succeeded: [], skipped: [], failed: [], freedBytes: 0 }

  for (const target of paths.slice(0, MAX_BULK_PATHS)) {
    if (!isPathSafe(target) || refusesDeletion(target) || isProtected(target)) {
      outcome.skipped.push({ path: target, reason: 'Protected or outside safe roots' })
      continue
    }
    mode === 'trash' ? await moveToTrash(target) : await removeEntry(target)
    outcome.succeeded.push(target)
  }
  return outcome
}`,
  },
  {
    label: 'AI',
    file: 'app/Support/Cleanup/ai-sessions.ts',
    code: `// Lists old AI coding transcripts and agent work folders while locking open sessions.
export const AI_TOOLS = {
  codex: 'Codex',
  claude: 'Claude Code',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  copilot: 'Copilot CLI',
}

export function classifySession(entry: Found, activeIds: Set<string>): AISessionItem {
  const kept = activeIds.has(entry.id)
    ? 'Active session in use right now'
    : containsGitRepo(entry.id) ? 'Contains a git repository' : ''
  return { id: entry.id, name: entry.name, bytes: measureDirSize(entry.id), kept }
}`,
  },
  {
    label: 'Targets',
    file: 'packages/clean/src/categories.ts',
    code: `// 260+ explicit macOS, browser, and developer targets. Never blind disk globs.
const MACOS_TARGETS: CleanTarget[] = [
  t('user-caches', 'User Caches', '\${HOME}/Library/Caches', 'cache', 'App caches', true),
  t('chrome-cache', 'Chrome Cache', '\${HOME}/Library/Caches/Google/Chrome', 'browser', 'Browser cache', true),
  t('xcode-derived', 'Xcode DerivedData', '\${HOME}/Library/Developer/Xcode/DerivedData', 'developer', 'Build products', true),
  t('cargo-cache', 'Cargo Registry Cache', '\${HOME}/.cargo/registry/cache', 'developer', 'Crate downloads', true),
  t('docker-data', 'Docker Data', '\${HOME}/Library/Containers/com.docker.docker', 'developer', 'Not rebuilt automatically', false),
]`,
  },
  {
    label: 'Duplicates',
    file: 'packages/disk/src/duplicates.ts',
    code: `// Three passes, cheapest first. Only a full content hash confirms a duplicate.
export function findDuplicates(options: DuplicateScanOptions = {}): DuplicateScanResult {
  const bySize = groupFilesByExactSize(options.path, options.minSize)
  const bySample = groupByHeadAndTailBytes(bySize)
  const confirmed = groupByFullContentHash(bySample)

  return {
    groups: confirmed.filter(group => group.files.length > 1),
    reclaimableBytes: sumRedundantCopies(confirmed),
  }
}`,
  },
  {
    label: 'Schedule',
    file: 'app/Support/Schedule/launchd.ts',
    code: `// Scheduled cleans register a real macOS launchd agent so they run even when closed.
export function buildLaunchAgentPlist(schedule: CleanSchedule): LaunchAgentPlist {
  return {
    Label: 'com.stacksjs.systemcleaner.schedule',
    ProgramArguments: [binaryPath(), 'clean', '--category', schedule.categories.join(',')],
    StartCalendarInterval: { Hour: schedule.hour, Minute: schedule.minute },
    RunAtLoad: false,
    // If the Mac was asleep at 3am, launchd catches up on the next wake.
    LowPriorityIO: true,
  }
}`,
  },
]

export interface HomeStat {
  value: string
  label: string
}

export const homeStats: HomeStat[] = [
  { value: '260+', label: 'Explicit macOS, browser, and developer targets sized before removal' },
  { value: '16', label: 'CLI subcommands sharing the same local engine as the desktop app' },
  { value: '0', label: 'Accounts, subscriptions, analytics scripts, or telemetry payloads' },
  { value: '100%', label: 'Local scans on Apple silicon macOS 15+, source open on GitHub' },
]

export interface SafetyProof {
  icon: string
  title: string
  body: string
  tag: string
  href: string
}

export const safetyProofs: SafetyProof[] = [
  {
    icon: 'i-f7-folder-fill',
    title: 'Home and /Applications only',
    body: 'Refuses every path outside your user directory and /Applications before touching disk.',
    tag: 'bulk-delete.ts',
    href: '/privacy',
  },
  {
    icon: 'i-f7-lock-shield-fill',
    title: 'Sensitive folders hardcoded off-limits',
    body: '.ssh, .gnupg, .aws, .kube, Keychains, and .env are refused even when named directly.',
    tag: 'core/safety',
    href: '/privacy',
  },
  {
    icon: 'i-f7-checkmark-shield-fill',
    title: 'Symlinks and active AI sessions protected',
    body: 'Never follows symlinks and keeps open Codex or Claude Code sessions locked.',
    tag: 'ai-sessions.ts',
    href: '/features/quick-clean',
  },
  {
    icon: 'i-f7-doc-checkmark-fill',
    title: 'Three honest outcomes per run',
    body: 'Reports removed, skipped, and failed separately so refusals never look like errors.',
    tag: 'BulkDeleteOutcome',
    href: '/features/quick-clean',
  },
  {
    icon: 'i-f7-trash-fill',
    title: 'Trash first for personal files and apps',
    body: 'Uninstalled apps, duplicates, and large files move to the Trash so Finder can put them back.',
    tag: 'moveManyToTrash',
    href: '/features/app-uninstaller',
  },
]

export interface SectionSwitcherTarget {
  id: string
  sectionId: string
  icon: string
  name: string
  surfaceTitle: string
  surfaceBadge: string
  note: string
  surfaceOutput: string
  image: string
  command: string
  secondCommand: string
  href: string
}

const SECTION_COMMANDS: Record<string, { badge: string, output: string, cmd1: string, cmd2: string, href: string }> = {
  cleanup: {
    badge: '260+ targets',
    output: 'Quick Clean, AI Sessions, Developer Junk, Scheduled Cleans',
    cmd1: 'system-cleaner clean --dry-run',
    cmd2: 'system-cleaner purge --dry-run',
    href: '/features/quick-clean',
  },
  storage: {
    badge: 'Live disk map',
    output: 'Disk Analyzer, Large Files, Hash-Verified Duplicates, Snapshots',
    cmd1: 'system-cleaner disk ~ --category',
    cmd2: 'system-cleaner duplicates --dry-run',
    href: '/features/disk-analyzer',
  },
  performance: {
    badge: 'Real-time local',
    output: 'System Health, Process Monitor, Startup Items, Mac Maintenance',
    cmd1: 'system-cleaner scan',
    cmd2: 'system-cleaner startup',
    href: '/features/system-health',
  },
  apps: {
    badge: 'Deep remnants',
    output: 'App Uninstaller, Orphaned Leftovers, Extensions, Software Updates',
    cmd1: 'system-cleaner leftovers --dry-run',
    cmd2: 'system-cleaner uninstall --list',
    href: '/features/app-uninstaller',
  },
  protection: {
    badge: 'Zero telemetry',
    output: 'Browser Privacy Cleanup, Cookie Keep-List, Protected Paths',
    cmd1: 'system-cleaner privacy --dry-run',
    cmd2: 'system-cleaner check',
    href: '/features/privacy-cleanup',
  },
}

export const sectionTargets: SectionSwitcherTarget[] = MARKETING_SECTIONS.map((section) => {
  const meta = SECTION_COMMANDS[section.id] || SECTION_COMMANDS.cleanup
  return {
    id: `target-${section.id}`,
    sectionId: section.id,
    icon: section.icon,
    name: section.label,
    surfaceTitle: section.headline,
    surfaceBadge: meta.badge,
    note: section.lede,
    surfaceOutput: meta.output,
    image: section.image,
    command: meta.cmd1,
    secondCommand: meta.cmd2,
    href: meta.href,
  }
})

export interface WorkflowHighlight {
  id: string
  title: string
  body: string
  command: string
  visual: 'clean' | 'developer' | 'disk'
}

export const workflowHighlights: WorkflowHighlight[] = [
  {
    id: 'clean',
    title: 'Review every path before anything goes.',
    body: 'Quick Clean lists every cache, log, and stale file with its byte size, leaving iPhone backups and Docker data unchecked by default.',
    command: 'system-cleaner clean --dry-run',
    visual: 'clean',
  },
  {
    id: 'developer',
    title: 'Reclaim toolchain and AI coding weight.',
    body: 'Target Xcode DerivedData, Cargo targets, node_modules, and old Codex or Claude transcripts without touching open sessions or git repos.',
    command: 'system-cleaner purge --dry-run',
    visual: 'developer',
  },
  {
    id: 'disk',
    title: 'Map the disk without freezing the window.',
    body: 'Background scans stream folder totals as they finish, and three-pass hashing confirms duplicate files byte for byte.',
    command: 'system-cleaner disk ~ --artifacts',
    visual: 'disk',
  },
]

export interface CliPrimitiveLine {
  kind: 'cmd' | 'ok' | 'info' | 'dim' | 'tree' | 'diff-add'
  text: string
  meta?: string
}

export interface CliPrimitive {
  id: string
  title: string
  command: string
  paneTitle: string
  lines: CliPrimitiveLine[]
}

export const cliPrimitives: CliPrimitive[] = [
  {
    id: 'dx-scan',
    title: 'Check whole-Mac health and reclaimable space',
    command: 'system-cleaner scan',
    paneTitle: 'system-cleaner scan',
    lines: [
      { kind: 'cmd', text: 'system-cleaner scan' },
      { kind: 'ok', text: 'CPU 14% · Memory 18.4 / 36 GB · Disk 517.6 GB free' },
      { kind: 'tree', text: 'Caches & Logs', meta: '11.4 GB reclaimable' },
      { kind: 'tree', text: 'Developer & AI Tooling', meta: '24.8 GB reclaimable' },
      { kind: 'tree', text: 'Login Items', meta: '9 active agents' },
      { kind: 'info', text: 'Run system-cleaner clean --dry-run to inspect paths' },
    ],
  },
  {
    id: 'dx-clean',
    title: 'Preview safe cache cleanup without deleting',
    command: 'system-cleaner clean --dry-run',
    paneTitle: 'system-cleaner clean --dry-run',
    lines: [
      { kind: 'cmd', text: 'system-cleaner clean --dry-run' },
      { kind: 'tree', text: '~/Library/Developer/Xcode/DerivedData', meta: '18.6 GB safe' },
      { kind: 'tree', text: '~/Library/Caches/Google/Chrome', meta: '2.1 GB safe' },
      { kind: 'tree', text: '~/.cargo/registry/cache', meta: '1.9 GB safe' },
      { kind: 'dim', text: 'Skipped: iOS Backups, Docker Data (not auto-rebuilt)' },
      { kind: 'ok', text: 'Dry run complete. 0 files modified.' },
    ],
  },
  {
    id: 'dx-purge',
    title: 'Purge stale project artifacts across checkouts',
    command: 'system-cleaner purge --path ~/Projects --dry-run',
    paneTitle: 'system-cleaner purge',
    lines: [
      { kind: 'cmd', text: 'system-cleaner purge --path ~/Projects --dry-run' },
      { kind: 'tree', text: '~/Projects/api/target', meta: '4.7 GB (Cargo.toml)' },
      { kind: 'tree', text: '~/Projects/web/node_modules', meta: '1.8 GB (package.json)' },
      { kind: 'tree', text: '~/Projects/cli/.zig-cache', meta: '640 MB (build.zig)' },
      { kind: 'diff-add', text: '+ Only matched beside real build manifests' },
      { kind: 'ok', text: '7.14 GB ready to reclaim across 3 projects' },
    ],
  },
  {
    id: 'dx-disk',
    title: 'Break down disk usage by folder and category',
    command: 'system-cleaner disk ~ --category',
    paneTitle: 'system-cleaner disk ~ --category',
    lines: [
      { kind: 'cmd', text: 'system-cleaner disk ~ --category' },
      { kind: 'tree', text: 'Developer & Containers', meta: '112.4 GB' },
      { kind: 'tree', text: 'Applications', meta: '64.2 GB' },
      { kind: 'tree', text: 'Media & Render Caches', meta: '48.9 GB' },
      { kind: 'tree', text: 'Documents & Projects', meta: '39.1 GB' },
      { kind: 'ok', text: 'Scanned locally in 1.4s with --json available' },
    ],
  },
  {
    id: 'dx-duplicates',
    title: 'Confirm byte-identical duplicates in three passes',
    command: 'system-cleaner duplicates --min-size 10 --dry-run',
    paneTitle: 'system-cleaner duplicates',
    lines: [
      { kind: 'cmd', text: 'system-cleaner duplicates --min-size 10 --dry-run' },
      { kind: 'info', text: 'Pass 1: size groups -> Pass 2: head+tail -> Pass 3: full hash' },
      { kind: 'tree', text: 'demo-recording-final.mov (3 copies)', meta: '2.4 GB redundant' },
      { kind: 'tree', text: 'product-export-4k.mp4 (2 copies)', meta: '1.1 GB redundant' },
      { kind: 'ok', text: 'Always keeps 1 copy; --delete moves extras to Trash' },
    ],
  },
  {
    id: 'dx-leftovers',
    title: 'Audit app leftovers and login items',
    command: 'system-cleaner leftovers --dry-run && system-cleaner startup',
    paneTitle: 'leftovers + startup',
    lines: [
      { kind: 'cmd', text: 'system-cleaner leftovers --dry-run && system-cleaner startup' },
      { kind: 'tree', text: '~/Library/Application Support/OldApp', meta: '840 MB orphan' },
      { kind: 'tree', text: '~/Library/Caches/com.oldapp.helper', meta: '310 MB orphan' },
      { kind: 'tree', text: '~/Library/LaunchAgents/com.updater.plist', meta: 'enabled' },
      { kind: 'ok', text: 'Review or disable each launch item one at a time' },
    ],
  },
]

export interface TargetPill {
  icon: string
  label: string
}

export const longTailTargets: TargetPill[] = [
  { icon: 'i-f7-hammer-fill', label: 'Xcode DerivedData' },
  { icon: 'i-f7-desktopcomputer', label: 'iOS Simulators' },
  { icon: 'i-f7-cube-box-fill', label: 'Cargo target/' },
  { icon: 'i-f7-chevron-left-slash-chevron-right', label: 'node_modules' },
  { icon: 'i-f7-bolt-fill', label: '.zig-cache & zig-out' },
  { icon: 'i-f7-tray-full-fill', label: 'Bun, pnpm & npm caches' },
  { icon: 'i-f7-layers-alt-fill', label: 'Codex work folders' },
  { icon: 'i-f7-sparkles', label: 'Claude Code transcripts' },
  { icon: 'i-f7-slider-horizontal-3', label: 'Cursor workspaces' },
  { icon: 'i-f7-cube-box-fill', label: 'Docker BuildX cache' },
  { icon: 'i-f7-chart-bar-alt-fill', label: 'Hugging Face models' },
  { icon: 'i-f7-eye-slash-fill', label: 'Chrome, Safari & Arc caches' },
  { icon: 'i-f7-arrow-down-circle-fill', label: 'Homebrew downloads' },
  { icon: 'i-f7-wand-stars', label: 'Final Cut render cache' },
  { icon: 'i-f7-wand-stars', label: 'Adobe media cache' },
  { icon: 'i-f7-gamecontroller-fill', label: 'Steam shader cache' },
  { icon: 'i-f7-bin-xmark-fill', label: 'Orphaned app support' },
  { icon: 'i-f7-clock-fill', label: 'Local Time Machine snapshots' },
  { icon: 'i-f7-gear-alt-fill', label: 'Launch agents & daemons' },
  { icon: 'i-f7-square-stack-3d-up-fill', label: 'Browser extensions' },
]

export interface CorePillar {
  icon: string
  title: string
  text: string
}

export const corePillars: CorePillar[] = [
  {
    icon: 'i-f7-lock-shield-fill',
    title: 'Local-only scans',
    text: 'Every file list, health reading, and process table stays on your Mac.',
  },
  {
    icon: 'i-f7-doc-text-search',
    title: 'Review before deleting',
    text: 'Inspect every path and byte size first so nothing vanishes behind a mystery meter.',
  },
  {
    icon: 'i-f7-checkmark-shield-fill',
    title: 'Hardcoded safety gate',
    text: 'SSH keys, cloud credentials, .env files, symlinks, and active AI sessions stay off-limits.',
  },
  {
    icon: 'i-f7-logo-apple',
    title: 'Built for macOS 15+',
    text: 'Native Craft desktop window, menu bar monitor, and Apple System Settings layout.',
  },
  {
    icon: 'i-f7-bolt-fill',
    title: 'Warm startup indexing',
    text: 'Prefetches disk totals and home-folder indices during splash startup without blocking scans.',
  },
  {
    icon: 'i-f7-chevron-left-slash-chevron-right',
    title: 'Full 16-command CLI',
    text: 'Drive the exact same cleanup, duplicate, disk, and startup engines from any terminal.',
  },
  {
    icon: 'i-f7-clock-fill',
    title: 'Real launchd schedules',
    text: 'Scheduled cleans run while the app is closed and catch up automatically after sleep.',
  },
  {
    icon: 'i-f7-logo-github',
    title: 'Free and open source',
    text: 'No account, no subscription, and every target path and network call is readable on GitHub.',
  },
]

export interface HomeFaq {
  question: string
  answer: string
  link?: { label: string, url: string }
}

export const homeFaqs: HomeFaq[] = [
  {
    question: 'Is it safe to delete what it finds?',
    answer: 'Quick Clean lists caches, logs, build output, and downloads that apps rebuild or fetch again, showing every path and size before you press Clean. Items that nothing rebuilds, such as iPhone backups, Docker data, and Mail attachments, are marked and left out of Select All Safe. Uninstalled apps, duplicates, and large files move to the Trash by default so Finder can put them back.',
    link: { label: 'Explore Quick Clean', url: '/features/quick-clean' },
  },
  {
    question: 'Is it really free?',
    answer: 'Yes. There is no subscription, no paid tier, and no account to create. The full source code, cleanup target table, and build scripts are public on GitHub.',
    link: { label: 'Read the source on GitHub', url: 'https://github.com/stacksjs/system-cleaner' },
  },
  {
    question: 'Does it send anything about my Mac?',
    answer: 'No. Every scan runs locally on your Mac. On its own, the app only checks once a day for a new version of SystemCleaner, which you can turn off in Settings. Bug reports stay off unless you opt in or choose to share one after a failure.',
    link: { label: 'Read the privacy page', url: '/privacy' },
  },
  {
    question: 'Why does it ask for Full Disk Access?',
    answer: 'macOS keeps some app caches, browser stores, and container data behind Full Disk Access. Without it, SystemCleaner still works and tells you exactly which items it could not read instead of quietly skipping them.',
    link: { label: 'See how Privacy Cleanup works', url: '/features/privacy-cleanup' },
  },
  {
    question: 'What does it find on a developer Mac?',
    answer: 'Build tool weight and AI coding remnants: node_modules, Cargo target folders, .zig-cache and zig-out, Xcode DerivedData, iOS Simulators, Docker caches, and old Codex, Claude Code, or Cursor transcripts. Developer Junk only matches project folders next to real build manifests, and open AI sessions stay locked.',
    link: { label: 'Developer use case', url: '/use-cases/developers' },
  },
  {
    question: 'Which Macs does it run on?',
    answer: 'macOS 15 Sequoia or later on Apple silicon. Both the native desktop app and the command-line tool ship together from every release.',
    link: { label: 'View latest release', url: 'https://github.com/stacksjs/system-cleaner/releases/latest' },
  },
]

const SITE_URL = 'https://systemcleaner.app'
const SITE_DESCRIPTION = 'A free, open-source Mac cleaner that shows every file before it goes. Clear safe junk, find large files and duplicates, trim startup items, and uninstall apps completely. Every scan runs on your Mac.'

/**
 * Combined Organization, WebSite, SoftwareApplication, and FAQPage structured
 * data, built here so `resources/views/index.stx` never holds a closing script
 * tag inside its `<script server>` block.
 */
export const homeJsonLd = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#org`,
      name: 'SystemCleaner',
      url: `${SITE_URL}/`,
      sameAs: [SOURCE_URL],
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: 'SystemCleaner',
      url: `${SITE_URL}/`,
      publisher: { '@id': `${SITE_URL}/#org` },
    },
    {
      '@type': 'SoftwareApplication',
      name: 'SystemCleaner',
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'macOS 15 Sequoia or later (Apple silicon)',
      description: SITE_DESCRIPTION,
      url: `${SITE_URL}/`,
      downloadUrl: DOWNLOAD_URL,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      isAccessibleForFree: true,
    },
    {
      '@type': 'FAQPage',
      '@id': `${SITE_URL}/#faq`,
      mainEntity: homeFaqs.map(faq => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: { '@type': 'Answer', text: faq.answer },
      })),
    },
  ],
})

export const homeJsonLdTag = `<script type="application/ld+json">${homeJsonLd}</script>`
