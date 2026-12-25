import { DOWNLOAD_URL, SOURCE_URL } from './distribution'
import { USE_CASES } from './use-cases'

/**
 * Structured content and synchronized animation timelines for the SystemCleaner
 * Rex-style marketing landing page (`resources/views/index.stx`).
 *
 * Leads with the native macOS desktop app and Menu Bar Monitor, keeping the
 * 16-command CLI as an optional power-user card lower on the page. Every fact,
 * screenshot, and safety guarantee maps directly to code in this repository.
 * Keep user-visible copy free of em-dashes and en-dashes.
 */

export interface HeroSidebarItem {
  label: string
  icon: string
  tone: 'overview' | 'cleanup' | 'storage' | 'performance' | 'apps' | 'protection'
  active?: boolean
  badge?: string
}

export interface HeroScanRow {
  title: string
  detail: string
  size: string
  status: string
  kind: 'safe' | 'active' | 'locked'
  icon: string
  delayMs: number
}

export interface HeroMenuBarEvent {
  kind: 'metric' | 'scan' | 'safe' | 'pass' | 'live'
  delayMs: number
  label: string
  detail: string
}

export interface HeroScene {
  device: string
  systemMeta: string
  totalReclaimable: string
  sidebar: HeroSidebarItem[]
  scanRows: HeroScanRow[]
  menubarEvents: HeroMenuBarEvent[]
}

export const heroScene: HeroScene = {
  device: 'Quick Clean',
  systemMeta: 'Macintosh HD · Apple silicon',
  totalReclaimable: '42.6 GB',
  sidebar: [
    { label: 'Overview', icon: 'i-f7-sparkles', tone: 'overview' },
    { label: 'Cleanup', icon: 'i-f7-trash-fill', tone: 'cleanup', active: true },
    { label: 'Storage', icon: 'i-f7-folder-fill', tone: 'storage' },
    { label: 'Performance', icon: 'i-f7-speedometer', tone: 'performance' },
    { label: 'Applications', icon: 'i-f7-app-fill', tone: 'apps', badge: '8' },
    { label: 'Protection', icon: 'i-f7-checkmark-shield-fill', tone: 'protection' },
  ],
  scanRows: [
    {
      title: 'Xcode & Build Caches',
      detail: 'DerivedData, simulators, and compiler caches',
      size: '18.6 GB',
      status: 'Safe to clear',
      kind: 'safe',
      icon: 'i-f7-hammer-fill',
      delayMs: 220,
    },
    {
      title: 'AI Coding Sessions',
      detail: 'Old Codex, Claude Code, and Cursor transcripts',
      size: '14.2 GB',
      status: 'Active kept',
      kind: 'active',
      icon: 'i-f7-layers-alt-fill',
      delayMs: 680,
    },
    {
      title: 'Browser & App Caches',
      detail: 'Safari, Chrome, Arc, Slack, and media previews',
      size: '6.4 GB',
      status: 'Safe to clear',
      kind: 'safe',
      icon: 'i-f7-sparkles',
      delayMs: 1120,
    },
    {
      title: 'Project Build Output',
      detail: 'node_modules, Cargo target/, and .zig-cache',
      size: '3.4 GB',
      status: 'Safe to clear',
      kind: 'safe',
      icon: 'i-f7-cube-box-fill',
      delayMs: 1540,
    },
    {
      title: 'Protected & Personal',
      detail: 'SSH keys, .env files, and iPhone backups',
      size: 'Kept',
      status: 'Locked',
      kind: 'locked',
      icon: 'i-f7-lock-shield-fill',
      delayMs: 1960,
    },
  ],
  menubarEvents: [
    {
      kind: 'metric',
      delayMs: 260,
      label: 'Disk Health',
      detail: '517.6 GB free on Macintosh HD',
    },
    {
      kind: 'scan',
      delayMs: 760,
      label: 'Quick Clean',
      detail: '260+ safe cache folders checked',
    },
    {
      kind: 'pass',
      delayMs: 1240,
      label: 'AI Sessions',
      detail: '14.2 GB old transcripts ready',
    },
    {
      kind: 'safe',
      delayMs: 1960,
      label: 'Safety Gate',
      detail: 'Keys, backups & open chats locked',
    },
    {
      kind: 'live',
      delayMs: 2380,
      label: 'Ready to Review',
      detail: '42.6 GB reclaimable on this Mac',
    },
  ],
}

export interface AppTourScreen {
  id: string
  label: string
  headline: string
  caption: string
  badge: string
  image: string
  href: string
  linkLabel: string
}

export const appTourScreens: AppTourScreen[] = [
  {
    id: 'tour-overview',
    label: 'Overview',
    headline: 'Your whole Mac in one quiet dashboard',
    caption: 'Health score, free disk space, login items, app updates, and browsing traces checked locally on your Mac.',
    badge: 'Home',
    image: '/images/showcase/overview.jpg',
    href: '/features/system-health',
    linkLabel: 'Explore System Health',
  },
  {
    id: 'tour-cleanup',
    label: 'Cleanup',
    headline: 'Review every cache before anything goes',
    caption: 'Quick Clean, AI Sessions, Developer Junk, orphaned app leftovers, and overnight schedules that catch up after sleep.',
    badge: '260+ targets',
    image: '/images/showcase/cleanup.jpg',
    href: '/features/quick-clean',
    linkLabel: 'Explore Quick Clean',
  },
  {
    id: 'tour-storage',
    label: 'Storage',
    headline: 'Map your drive without freezing the window',
    caption: 'Interactive folder sizing, Largest Files, three-pass hash-verified Duplicates, Similar Images, and local snapshots.',
    badge: 'Live disk map',
    image: '/images/showcase/storage.jpg',
    href: '/features/disk-analyzer',
    linkLabel: 'Explore Disk Analyzer',
  },
  {
    id: 'tour-performance',
    label: 'Speed',
    headline: 'See what opens at login and uses CPU',
    caption: 'Real-time Process Monitor, Startup Items split by user and system, and plain-English macOS Maintenance tasks.',
    badge: 'Real-time',
    image: '/images/showcase/performance.jpg',
    href: '/features/startup-items',
    linkLabel: 'Explore Performance',
  },
  {
    id: 'tour-apps',
    label: 'Apps',
    headline: 'Remove apps together with hidden leftovers',
    caption: 'Deep App Uninstaller, browser Extension Audit across profiles, and non-blocking macOS, Homebrew, and Pantry updates.',
    badge: 'Deep uninstall',
    image: '/images/showcase/apps.jpg',
    href: '/features/app-uninstaller',
    linkLabel: 'Explore App Uninstaller',
  },
  {
    id: 'tour-protection',
    label: 'Privacy',
    headline: 'Clear browsing traces without signing out everywhere',
    caption: 'Clear history and site data per browser while keeping cookies for the sites you choose to stay signed in to.',
    badge: 'Local only',
    image: '/images/showcase/protection.jpg',
    href: '/features/privacy-cleanup',
    linkLabel: 'Explore Privacy Cleanup',
  },
]

export interface HomeStat {
  value: string
  label: string
}

export const homeStats: HomeStat[] = [
  { value: '260+', label: 'Explicit macOS, browser, and app cache locations sized before removal' },
  { value: '12', label: 'Focused maintenance tools across five clear macOS sections' },
  { value: '0', label: 'Accounts, subscriptions, tracking pixels, or telemetry payloads' },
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
    title: 'Home folder and /Applications only',
    body: 'Refuses every path outside your user folder and /Applications before touching disk.',
    tag: 'Scoped',
    href: '/privacy',
  },
  {
    icon: 'i-f7-lock-shield-fill',
    title: 'Sensitive folders hardcoded off-limits',
    body: 'SSH keys, cloud credentials, Keychains, and .env files are always refused automatically.',
    tag: 'Locked',
    href: '/privacy',
  },
  {
    icon: 'i-f7-checkmark-shield-fill',
    title: 'Symlinks and active AI sessions protected',
    body: 'Never follows linked folders and keeps open Codex or Claude Code sessions locked.',
    tag: 'Protected',
    href: '/features/quick-clean',
  },
  {
    icon: 'i-f7-doc-checkmark-fill',
    title: 'Three honest outcomes after every clean',
    body: 'Shows removed, skipped, and failed items separately so nothing disappears or fails quietly.',
    tag: 'Transparent',
    href: '/features/quick-clean',
  },
  {
    icon: 'i-f7-trash-fill',
    title: 'Trash first for personal files and apps',
    body: 'Uninstalled apps, duplicates, and large files move to the Trash so Finder can restore them.',
    tag: 'Recoverable',
    href: '/features/app-uninstaller',
  },
]

export interface AudienceSwitcherPanel {
  id: string
  name: string
  shortName: string
  iconClass: string
  headline: string
  summary: string
  metric: string
  items: string[]
  href: string
}

export const audiencePanels: AudienceSwitcherPanel[] = USE_CASES.map(useCase => ({
  id: `target-${useCase.slug}`,
  name: useCase.name,
  shortName: useCase.shortName,
  iconClass: `i-f7-${useCase.icon}`,
  headline: useCase.headline,
  summary: useCase.summary,
  metric: useCase.metric,
  items: useCase.reclaims.flatMap(group => group.items).slice(0, 5),
  href: `/use-cases/${useCase.slug}`,
}))

export interface WorkflowHighlight {
  id: string
  title: string
  body: string
  badge: string
  href: string
  linkLabel: string
  visual: 'clean' | 'developer' | 'disk'
}

export const workflowHighlights: WorkflowHighlight[] = [
  {
    id: 'clean',
    title: 'Review every path before anything goes.',
    body: 'Quick Clean lists every cache, log, and stale file with its byte size, leaving iPhone backups and Docker data unchecked by default.',
    badge: 'Review first',
    href: '/features/quick-clean',
    linkLabel: 'See Quick Clean',
    visual: 'clean',
  },
  {
    id: 'developer',
    title: 'Reclaim AI sessions and build caches safely.',
    body: 'Clear Xcode DerivedData, Cargo targets, node_modules, and old Codex or Claude transcripts without touching open sessions or git repos.',
    badge: 'Active sessions locked',
    href: '/use-cases/developers',
    linkLabel: 'See developer cleanup',
    visual: 'developer',
  },
  {
    id: 'disk',
    title: 'Map the disk without freezing the window.',
    body: 'Background scans stream folder totals as they arrive, and three-pass hashing confirms duplicate files byte for byte.',
    badge: 'Stays responsive',
    href: '/features/disk-analyzer',
    linkLabel: 'See Disk Analyzer',
    visual: 'disk',
  },
]

export interface WalkthroughRow {
  label: string
  sub: string
  meta: string
  tone: 'ok' | 'accent' | 'muted' | 'locked'
}

export interface WalkthroughStep {
  id: string
  title: string
  summary: string
  windowTitle: string
  windowBadge: string
  icon: string
  href: string
  rows: WalkthroughRow[]
  footerNote: string
}

export const walkthroughSteps: WalkthroughStep[] = [
  {
    id: 'dx-overview',
    title: 'Check whole-Mac health at a glance',
    summary: 'See CPU, memory, free storage, login items, and safe reclaimable space in one native Overview window.',
    windowTitle: 'Overview · Macintosh HD',
    windowBadge: 'Local health check',
    icon: 'i-f7-heart-fill',
    href: '/features/system-health',
    rows: [
      { label: 'Cleanup', sub: 'Caches, logs, and stale build files ready to inspect', meta: '42.6 GB', tone: 'ok' },
      { label: 'Storage', sub: 'Free space remaining on Macintosh HD', meta: '517.6 GB free', tone: 'accent' },
      { label: 'Startup Items', sub: 'Background agents opening when you sign in', meta: '9 active', tone: 'muted' },
      { label: 'App Updates', sub: 'macOS, Homebrew, and Pantry checked in background', meta: '4 ready', tone: 'accent' },
    ],
    footerNote: 'Background splash indexing prefetches totals as the app opens.',
  },
  {
    id: 'dx-clean',
    title: 'Clear safe caches after reviewing each folder',
    summary: 'Select All Safe ticks rebuildable caches and logs while leaving backups, Mail attachments, and Docker unchecked.',
    windowTitle: 'Quick Clean · 260+ targets',
    windowBadge: 'Review before deleting',
    icon: 'i-f7-sparkles',
    href: '/features/quick-clean',
    rows: [
      { label: 'Xcode DerivedData', sub: 'Rebuilds automatically on your next build', meta: '18.6 GB', tone: 'ok' },
      { label: 'Chrome, Safari & Arc Caches', sub: 'Temporary web cache and shader files', meta: '3.2 GB', tone: 'ok' },
      { label: 'Application Logs & Crash Reports', sub: 'Diagnostic text logs from past runs', meta: '840 MB', tone: 'ok' },
      { label: 'iPhone & iPad Backups', sub: 'Not rebuilt automatically, left unchecked', meta: 'Unchecked', tone: 'locked' },
    ],
    footerNote: 'Every row shows its real folder path and byte total before you confirm.',
  },
  {
    id: 'dx-disk',
    title: 'Find what is taking space without waiting',
    summary: 'Disk Analyzer maps your largest folders in the background so you can drill in while sizing finishes.',
    windowTitle: 'Disk Analyzer · Home folder',
    windowBadge: 'Live background scan',
    icon: 'i-f7-chart-pie-fill',
    href: '/features/disk-analyzer',
    rows: [
      { label: 'Developer & Toolchains', sub: 'Xcode, simulators, Cargo, and node_modules', meta: '112.4 GB', tone: 'accent' },
      { label: 'Applications', sub: 'Installed bundles and shared support frameworks', meta: '64.2 GB', tone: 'muted' },
      { label: 'Media & Render Caches', sub: 'Final Cut, DaVinci Resolve, and Adobe previews', meta: '48.9 GB', tone: 'ok' },
      { label: 'Local Time Machine Snapshots', sub: 'APFS snapshots holding space from deleted files', meta: '14.1 GB', tone: 'muted' },
    ],
    footerNote: 'Right-click any row to Reveal in Finder, Move to Trash, or Protect.',
  },
  {
    id: 'dx-duplicates',
    title: 'Confirm identical duplicates in three passes',
    summary: 'Matches by exact size, then head and tail bytes, then a full content hash before listing a single duplicate.',
    windowTitle: 'Duplicate Finder · Hash verified',
    windowBadge: 'Always keeps 1 copy',
    icon: 'i-f7-square-on-square',
    href: '/features/duplicate-finder',
    rows: [
      { label: 'Pass 1: Exact byte size', sub: 'Skips every unique file size immediately', meta: 'Instant', tone: 'muted' },
      { label: 'Pass 2: Head & tail sample', sub: 'Eliminates mismatches without reading gigabytes', meta: 'Fast check', tone: 'muted' },
      { label: 'Pass 3: Full SHA-256 hash', sub: 'Confirms every duplicate group byte for byte', meta: 'Verified', tone: 'ok' },
      { label: 'demo-recording-final.mov', sub: '3 identical copies found, 1 always protected', meta: '2.4 GB free', tone: 'accent' },
    ],
    footerNote: 'Redundant copies move to the Trash by default so you can restore them.',
  },
  {
    id: 'dx-uninstall',
    title: 'Uninstall apps together with hidden leftovers',
    summary: 'Dragging an app to Trash leaves preferences, caches, and launch agents behind. Review every leftover first.',
    windowTitle: 'App Uninstaller · Deep remnants',
    windowBadge: 'Moves to Trash',
    icon: 'i-f7-bin-xmark-fill',
    href: '/features/app-uninstaller',
    rows: [
      { label: 'Application Bundle', sub: '/Applications/ExampleApp.app', meta: '610 MB', tone: 'ok' },
      { label: 'Application Support', sub: '~/Library/Application Support/ExampleApp', meta: '840 MB', tone: 'ok' },
      { label: 'Caches & Saved State', sub: '~/Library/Caches/com.example.app', meta: '310 MB', tone: 'ok' },
      { label: 'User Settings & Models', sub: 'Marked clearly so you can uncheck and keep', meta: 'Optional', tone: 'locked' },
    ],
    footerNote: 'Uncheck any support folder you want to preserve before removing.',
  },
  {
    id: 'dx-schedule',
    title: 'Run safe cleans on a real macOS schedule',
    summary: 'Uses a native macOS launch agent so scheduled cleans run when the app is closed and catch up after sleep.',
    windowTitle: 'Scheduled Cleaning · launchd',
    windowBadge: 'Runs closed',
    icon: 'i-f7-clock-fill',
    href: '/features/scheduled-cleaning',
    rows: [
      { label: 'Cadence', sub: 'Weekly safe cache clean at 3:00 AM', meta: 'Scheduled', tone: 'accent' },
      { label: 'Sleep catch-up', sub: 'Runs automatically on next wake if Mac was asleep', meta: 'Native macOS', tone: 'ok' },
      { label: 'Safety scope', sub: 'Only safe, rebuildable caches and logs included', meta: 'Safe only', tone: 'ok' },
      { label: 'Cleanup History', sub: 'Every run logged locally with exact bytes freed', meta: 'On this Mac', tone: 'muted' },
    ],
    footerNote: 'Pause, adjust, or turn off your schedule anytime inside System Settings.',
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

export const cliBonusCommands = [
  { name: 'scan', note: 'Whole-Mac health summary' },
  { name: 'clean --dry-run', note: 'Preview safe caches' },
  { name: 'disk ~', note: 'Folder & category usage' },
  { name: 'duplicates', note: '3-pass hash check' },
  { name: 'purge', note: 'Project build artifacts' },
  { name: 'leftovers', note: 'Orphaned app data' },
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
    text: 'Native desktop window, menu bar monitor, and Apple System Settings layout.',
  },
  {
    icon: 'i-f7-bolt-fill',
    title: 'Warm startup indexing',
    text: 'Prefetches disk totals and folder indices as the app opens without blocking scans.',
  },
  {
    icon: 'i-f7-clock-fill',
    title: 'Real macOS schedules',
    text: 'Scheduled cleans run while the app is closed and catch up automatically after sleep.',
  },
  {
    icon: 'i-f7-chevron-left-slash-chevron-right',
    title: 'Optional 16-command CLI',
    text: 'Script the exact same local cleanup and disk engines from the terminal whenever you want.',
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
    question: 'Which platforms does it run on?',
    answer: 'macOS 15 Sequoia or later on Apple silicon is the primary native desktop build, with menu bar monitoring and notarized installers. Windows 11 (x64) and Linux (x64) desktop and CLI builds also ship from every GitHub release.',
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
      operatingSystem: 'macOS 15 Sequoia or later (Apple silicon), Windows 11 (x64), Linux (x64)',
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
