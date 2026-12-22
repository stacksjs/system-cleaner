/**
 * The Settings window's behaviour.
 *
 * Markup lives in `resources/layouts/settings.stx` (the shell),
 * `resources/components/SettingsSidebar.stx` (the rows) and
 * `resources/views/app/settings.stx` (the panes). This file is the wiring:
 * which pane a row selects, what each control reads, what it writes, and where
 * that lands.
 *
 * It is a bundled script rather than a `<script client>` block because it
 * imports `@stacksjs/desktop/browser` — an stx client block is shipped into
 * the HTML as written, with no module resolution, so it cannot reach the
 * bridge. That is the same split `settings-panel.ts` and `app-menu.ts` use.
 *
 * Everything here degrades in a browser, where this page is also reachable and
 * there is no bridge at all: the login item reads false, the window
 * appearance call is skipped, and Cmd+W does nothing.
 */
import { biometric, nativeAutoLaunch, nativeWindow, shell } from '@stacksjs/desktop/browser'

import { COLOR_MODES, currentColorMode, setColorMode, syncSystemAppearanceTraits, watchAppearance } from '../lib/appearance'
import type { ColorMode } from '../lib/appearance'
import { SETTINGS_CHANNEL } from '../lib/app-windows'
import { sendNativeNotice } from '../lib/cleanup-notifications'
import { formatNotificationPermissionStatus, getNotificationPermissionStatus, hapticSelection, syncDockBadge } from '../lib/native-bridge'
import { PREF_DEFAULTS, PREFS_KEY, readMenuBarStat, readPref } from '../lib/preferences'

/** Which pane was open when Settings was last closed. */
const LAST_PANE_KEY = 'systemcleaner-settings-pane'

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function readJson(key: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  }
  catch {
    // A private window, a cleared store, or something else's JSON under our
    // key. Defaults are a correct answer to all three.
    return {}
  }
}

function writeJson(key: string, value: Record<string, unknown>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  }
  catch {
    // Nothing to do and nothing worth saying: the control still moved, and the
    // setting simply will not survive the window.
  }
}

function writePref(key: string, value: boolean | string): void {
  const prefs = readJson(PREFS_KEY)
  prefs[key] = value
  writeJson(PREFS_KEY, prefs)
}

// ---------------------------------------------------------------------------
// Control sync
// ---------------------------------------------------------------------------

function syncSegmented(id: string, value: string): void {
  for (const option of Array.from(document.querySelectorAll<HTMLElement>(`[data-option="${id}"]`))) {
    const selected = option.getAttribute('data-value') === value
    option.toggleAttribute('data-active', selected)
    option.setAttribute('aria-checked', String(selected))
  }
}

function syncSwitch(id: string, on: boolean): void {
  const control = document.querySelector<HTMLElement>(`[data-switch="${id}"]`)
  if (!control)
    return
  control.toggleAttribute('data-on', on)
  control.setAttribute('aria-checked', String(on))
}

function setValue(id: string, text: string): void {
  for (const slot of Array.from(document.querySelectorAll<HTMLElement>(`[data-value="${id}"]`)))
    slot.textContent = text
}

// ---------------------------------------------------------------------------
// Panes
// ---------------------------------------------------------------------------

/**
 * The pane history, so the toolbar's arrows mean something.
 *
 * A plain array with a cursor rather than the browser's own history: this
 * window never navigates — every pane is in the document from the start — and
 * pushing states onto `history` would make the back arrow eventually leave the
 * page entirely.
 */
const trail: string[] = []
let trailIndex = -1

function panes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-pane]'))
}

function showPane(id: string): void {
  // Found before anything is hidden. Switching to a pane that does not exist
  // would otherwise leave the window blank under a title that did not change,
  // which looks like the app broke rather than like a row pointing at nothing.
  const shown = panes().find(pane => pane.getAttribute('data-pane') === id)
  if (!shown)
    return

  for (const pane of panes())
    pane.toggleAttribute('data-active', pane === shown)

  // The list rows only. The alert row above them points at the same pane, and
  // lighting both up shows one selection twice — the row in the list is where
  // that pane lives, and the alert is a shortcut to it.
  for (const row of document.querySelectorAll<HTMLElement>('.set-row[data-pane-link]')) {
    const selected = row.getAttribute('data-pane-link') === id
    row.toggleAttribute('data-active', selected)
    if (selected) row.setAttribute('aria-current', 'page')
    else row.removeAttribute('aria-current')
  }

  const paneTitle = shown.getAttribute('data-pane-title') || id
  const title = document.querySelector<HTMLElement>('.set-pane-title')
  if (title)
    title.textContent = paneTitle
  document.title = `Settings — ${paneTitle}`
  void nativeWindow.setTitle(`Settings — ${paneTitle}`)

  // Scrolled to the top, because it is a different screen — not a continuation
  // of the one that was there.
  document.querySelector('.set-body')?.scrollTo({ top: 0 })

  try {
    localStorage.setItem(LAST_PANE_KEY, id)
  }
  catch {
    // Fall back to General on the next cold open.
  }

  // Show the pane before kicking off its data work.
  requestAnimationFrame(() => {
    if (shown.hasAttribute('data-active')) loadPane(id)
  })
}

function goTo(id: string): void {
  if (!id || trail[trailIndex] === id)
    return
  // Anything ahead of the cursor is a future that was replaced by this choice,
  // exactly as a browser drops its forward stack on a new navigation.
  trail.splice(trailIndex + 1)
  trail.push(id)
  trailIndex = trail.length - 1
  showPane(id)
  syncHistoryButtons()
}

function step(delta: number): void {
  const next = trailIndex + delta
  if (next < 0 || next >= trail.length)
    return
  trailIndex = next
  showPane(trail[trailIndex])
  syncHistoryButtons()
}

function syncHistoryButtons(): void {
  const back = document.querySelector<HTMLButtonElement>('[data-history-back]')
  const forward = document.querySelector<HTMLButtonElement>('[data-history-forward]')
  if (back)
    back.disabled = trailIndex <= 0
  if (forward)
    forward.disabled = trailIndex >= trail.length - 1
}

function firstPane(): string {
  if (new URLSearchParams(location.search).get('pane') === 'software-update')
    return 'software-update'
  try {
    const stored = localStorage.getItem(LAST_PANE_KEY)
    if (stored && panes().some(pane => pane.dataset.pane === stored))
      return stored
  }
  catch {
    // Fall through to the first pane in the document.
  }
  return panes()[0]?.getAttribute('data-pane') || 'general'
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * Filter the sidebar by what a row is called.
 *
 * Rows only, not the settings inside them: matching a pane's contents would
 * mean showing a row whose visible label has nothing to do with what was
 * typed, and the row is what gets clicked either way.
 */
function applySearch(query: string): void {
  const needle = query.trim().toLowerCase()
  const nav = document.querySelector<HTMLElement>('.set-nav')
  const field = document.querySelector<HTMLElement>('[data-search-field]')
  field?.toggleAttribute('data-filled', needle.length > 0)
  if (!nav)
    return

  let matches = 0
  for (const row of Array.from(nav.querySelectorAll<HTMLElement>('[data-search-terms]'))) {
    const hit = !needle || (row.getAttribute('data-search-terms') || '').toLowerCase().includes(needle)
    row.hidden = !hit
    if (hit)
      matches += 1
  }

  // A group whose every row is hidden would otherwise leave its padding behind
  // as a gap with nothing in it.
  for (const group of Array.from(nav.querySelectorAll<HTMLElement>('[data-nav-group]'))) {
    const visible = Array.from(group.querySelectorAll<HTMLElement>('[data-search-terms]')).some(r => !r.hidden)
    group.hidden = !visible
  }

  // Everything above the groups is the account, the update alert and the
  // privacy note — none of it is a search result, so a search hides it.
  const searching = needle.length > 0
  const account = document.querySelector<HTMLElement>('[data-account]')
  if (account && account.dataset.loaded === 'true')
    account.hidden = searching
  const notice = document.querySelector<HTMLElement>('.set-notice')
  if (notice)
    notice.hidden = searching
  const alert = document.querySelector<HTMLElement>('[data-update-alert]')
  if (alert)
    alert.style.display = searching ? 'none' : ''

  nav.toggleAttribute('data-empty', matches === 0)
}

// ---------------------------------------------------------------------------
// Data the window shows
// ---------------------------------------------------------------------------

function post<T>(endpoint: string, body: unknown = {}): Promise<T | null> {
  return fetch(`/api${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
    .then(r => r.json() as Promise<T>)
    .catch(() => null)
}

/**
 * Whose Mac this is.
 *
 * The row stays hidden until this answers. A row with an empty circle and no
 * name in it reads as broken; no row at all reads as a window that simply does
 * not have that section.
 */
function loadAccount(): void {
  const row = document.querySelector<HTMLElement>('[data-account]')
  if (!row)
    return

  void post<{ success?: boolean, fullName?: string, shortName?: string, picture?: string | null, hostName?: string }>('/user-profile')
    .then((d) => {
      if (!d?.success)
        return

      const name = d.fullName || d.shortName || ''
      const nameSlot = row.querySelector<HTMLElement>('[data-account-name]')
      if (nameSlot && name)
        nameSlot.textContent = name

      const subSlot = row.querySelector<HTMLElement>('[data-account-sub]')
      if (subSlot && d.hostName)
        subSlot.textContent = d.hostName

      const avatar = row.querySelector<HTMLElement>('[data-account-avatar]')
      if (avatar) {
        if (d.picture) {
          const img = document.createElement('img')
          img.src = d.picture
          img.alt = ''
          avatar.replaceChildren(img)
        }
        else if (name) {
          // The initial, not a generic silhouette: a letter that is *yours*
          // still personalises the corner, and a grey bust does not.
          avatar.textContent = name.trim().charAt(0).toUpperCase()
        }
      }

      row.dataset.loaded = 'true'
      row.hidden = false
    })
}

/**
 * The count on the alert row.
 *
 * Everything the Mac has waiting, plus SystemCleaner's own update if there is
 * one — which is the sum System Settings shows, and the only number a person
 * reads that row for.
 */
function loadUpdateCount(): void {
  const alert = document.querySelector<HTMLElement>('[data-update-alert]')
  const count = document.querySelector<HTMLElement>('[data-update-count]')
  if (!alert || !count)
    return

  void Promise.all([
    post<{ success?: boolean, total?: number }>('/updates-summary'),
    post<{ stage?: string }>('/self-update/status'),
  ]).then(([summary, self]) => {
    const waiting = (summary?.success ? (summary.total || 0) : 0)
      + (self?.stage === 'available' || self?.stage === 'ready' ? 1 : 0)

    count.textContent = waiting > 99 ? '99+' : String(waiting)
    alert.toggleAttribute('data-visible', waiting > 0)
  })
}

function renderProtectedPaths(paths: Array<{ path?: string, reason?: string }>): void {
  const container = document.querySelector<HTMLElement>('[data-protected-list]')
  setValue('protectedCount', String(paths.length))
  if (!container) return
  container.textContent = ''
  for (const entry of paths) {
    const targetPath = entry.path || ''
    if (!targetPath) continue
    const row = document.createElement('div')
    row.className = 'set-protected-item'
    const label = document.createElement('span')
    label.className = 'set-protected-path'
    label.title = entry.reason ? `${targetPath} — ${entry.reason}` : targetPath
    label.textContent = targetPath
    const reveal = document.createElement('button')
    reveal.type = 'button'
    reveal.className = 'set-btn set-btn-sm'
    reveal.textContent = 'Reveal'
    reveal.addEventListener('click', () => {
      void window.revealPath?.(targetPath)
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'set-btn set-btn-sm'
    remove.textContent = 'Remove'
    remove.addEventListener('click', () => {
      remove.disabled = true
      setValue('protectedError', '')
      void post<{ success?: boolean, error?: string }>('/unprotect-path', { path: targetPath })
        .then((d) => {
          if (d?.success) loadProtectedPaths()
          else setValue('protectedError', failure(`${targetPath} is still protected`, d))
        })
        .finally(() => { remove.disabled = false })
    })
    row.append(label, reveal, remove)
    container.appendChild(row)
  }
}

/** What did not happen, then the server's reason or what to try. */
function failure(what: string, response: { error?: string } | null): string {
  return `${what}. ${response?.error || 'Try again.'}`
}

/** A list that could not be read keeps what it showed. An empty one would say nothing is protected. */
function loadProtectedPaths(): void {
  void post<{ success?: boolean, error?: string, paths?: Array<{ path?: string, reason?: string }> }>('/protected-paths').then((d) => {
    if (d?.success && Array.isArray(d.paths)) {
      setValue('protectedError', '')
      renderProtectedPaths(d.paths)
    }
    else {
      setValue('protectedError', failure('Your protected folders could not be loaded', d))
    }
  })
}

function loadCleaningCounts(): void {
  loadProtectedPaths()
  void post<{ success?: boolean, domains?: unknown[] }>('/kept-cookies')
    .then(d => setValue('keptCookieCount', d?.success && Array.isArray(d.domains) ? String(d.domains.length) : 'Could not load'))
}

/**
 * The schedule, which is the one group of controls here whose state lives on
 * the machine rather than in this window.
 *
 * Held whole rather than field by field: `/api/schedule-save` replaces the
 * record, so flipping one switch has to send back everything else the Schedule
 * screen chose — the times, the target list — or saving from here would quietly
 * wipe them.
 */
interface SchedulePayload {
  success?: boolean
  error?: string
  spec?: { enabled?: boolean, frequency?: string, hour?: number, minute?: number, weekday?: number, day?: number }
  targetIds?: string[]
  includePrivacy?: boolean
  emptyTrash?: boolean
  description?: string
  lastRunAt?: string | null
  lastFreedFormatted?: string
  lastStatus?: string | null
  installed?: boolean
}

let schedule: SchedulePayload = {}
let scheduleBusy = false

function syncScheduleControls(): void {
  const controls = document.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('[data-pane="schedule"] :is([data-switch], [data-select])')
  for (const control of controls)
    control.disabled = scheduleBusy || !schedule.success
}

function paintSchedule(): void {
  const spec = schedule.spec || {}
  syncSwitch('scheduleEnabled', spec.enabled === true)
  syncSwitch('scheduleIncludePrivacy', schedule.includePrivacy === true)
  syncSwitch('scheduleEmptyTrash', schedule.emptyTrash === true)

  const select = document.querySelector<HTMLSelectElement>('[data-select="scheduleFrequency"]')
  if (select && spec.frequency)
    select.value = spec.frequency

  setValue('scheduleDescription', schedule.description || 'Not scheduled')
  setValue(
    'scheduleLastRun',
    schedule.lastRunAt
      ? `${new Date(schedule.lastRunAt).toLocaleString()}${schedule.lastFreedFormatted ? ` · ${schedule.lastFreedFormatted}` : ''}`
      : 'Never',
  )
}

function loadSchedule(): void {
  if (scheduleBusy) return
  scheduleBusy = true
  syncScheduleControls()
  void post<SchedulePayload>('/schedule').then((d) => {
    if (d?.success) {
      schedule = d
      paintSchedule()
    }
    else if (!schedule.success) setValue('scheduleDescription', 'Could not load schedule')
  }).finally(() => {
    scheduleBusy = false
    syncScheduleControls()
  })
}

/**
 * Save the schedule, then paint what came back rather than what was asked for.
 *
 * The agent normalises the spec and recomputes the description, and a launch
 * agent that failed to install leaves `enabled` false however the switch was
 * moved. Showing the request would be a switch that says on next to a schedule
 * that is not running.
 */
function saveSchedule(patch: Partial<SchedulePayload>): void {
  if (scheduleBusy || !schedule.success) return
  scheduleBusy = true
  syncScheduleControls()
  setValue('scheduleSaveError', '')
  const next: SchedulePayload = {
    ...schedule,
    ...patch,
    spec: { ...(schedule.spec || {}), ...(patch.spec || {}) },
  }

  void post<SchedulePayload>('/schedule-save', {
    spec: next.spec,
    targetIds: next.targetIds ?? [],
    includePrivacy: next.includePrivacy === true,
    emptyTrash: next.emptyTrash === true,
  }).then((d) => {
    // An installation failure can still return the schedule that was saved.
    if (d?.spec) schedule = { ...d, success: true }
    paintSchedule()
    if (!d?.success)
      setValue('scheduleSaveError', d?.error || 'Could not save the schedule. Try again.')
  }).finally(() => {
    scheduleBusy = false
    syncScheduleControls()
  })
}

/**
 * Turn scheduled cleaning off and put this pane's options back.
 *
 * The time and the folder list stay: they are chosen on the Schedule screen,
 * and nothing runs until the schedule is switched on again. A schedule already
 * at its defaults is not saved, so the App Store edition, which refuses the
 * save, does not report a failure for something it never had.
 *
 * Resolves to the reason it failed, or null.
 */
async function resetSchedule(): Promise<string | null> {
  scheduleBusy = true
  syncScheduleControls()
  try {
    const current = await post<SchedulePayload>('/schedule')
    if (!current?.success) return failure('The schedule could not be read', current)
    schedule = current
    const spec = current.spec || {}
    if (!spec.enabled && !current.installed && spec.frequency === 'weekly' && !current.includePrivacy && !current.emptyTrash)
      return null

    const saved = await post<SchedulePayload>('/schedule-save', {
      spec: { ...spec, enabled: false, frequency: 'weekly' },
      targetIds: current.targetIds ?? [],
      includePrivacy: false,
      emptyTrash: false,
    })
    if (saved?.spec) schedule = { ...saved, success: true }
    if (!saved?.success) return failure('Scheduled cleaning was not reset', saved)
    return saved.installed ? 'Scheduled cleaning could not be turned off. Turn it off in Schedule.' : null
  }
  finally {
    scheduleBusy = false
    if (schedule.success) paintSchedule()
    syncScheduleControls()
  }
}

/**
 * The switches the agent acts on itself, read from it rather than from
 * localStorage. Painted from the answer only: a switch that showed what was
 * asked for, when the write failed, would say history is off while every
 * clean was still being written down.
 */
interface AppPreferencesPayload {
  success?: boolean
  recordHistory?: boolean
  shareBugReports?: boolean
  historyDays?: number
  error?: string
}

function paintAppPreferences(d: AppPreferencesPayload | null): void {
  if (!d?.success)
    return
  if (typeof d.recordHistory === 'boolean')
    syncSwitch('recordHistory', d.recordHistory)
  if (typeof d.shareBugReports === 'boolean')
    syncSwitch('shareBugReports', d.shareBugReports)
  const keep = document.querySelector<HTMLSelectElement>('[data-select="historyDays"]')
  if (keep && typeof d.historyDays === 'number')
    keep.value = String(d.historyDays)
}

function loadAppPreferences(): void {
  void post<AppPreferencesPayload>('/app-preferences').then(paintAppPreferences)
}

function saveAppPreferences(patch: { recordHistory?: boolean, shareBugReports?: boolean, historyDays?: number }): void {
  setValue('preferencesError', '')
  void post<AppPreferencesPayload>('/app-preferences-save', patch).then((d) => {
    if (d?.success) {
      paintAppPreferences(d)
      return
    }
    setValue('preferencesError', failure('That setting was not saved', d))
    loadAppPreferences()
  })
}

/** Shortening it deletes what falls outside at once, so that is asked about first. */
async function changeHistoryDays(select: HTMLSelectElement): Promise<void> {
  const historyDays = Number(select.value)
  if (historyDays > 0 && !await window.nativeConfirm({
    title: `Delete activity older than ${historyDays === 365 ? 'one year' : `${historyDays} days`}?`,
    message: 'Older sessions, visits and actions are deleted now and as they age. This cannot be undone. Cleanup totals are kept.',
    confirmLabel: 'Delete Older Activity',
    destructive: true,
  })) {
    loadAppPreferences()
    return
  }
  saveAppPreferences({ historyDays })
}

function loadMachine(): void {
  void post<{
    success?: boolean
    hostname?: string
    macosVersion?: string
    cpuLabel?: string
    cpuCores?: number
    totalMemGB?: string
    diskTotal?: string
    diskUsed?: string
    diskAvail?: string
    diskPercent?: number
  }>('/dashboard-stats').then((d) => {
    if (!d?.success)
      return
    setValue('hostName', d.hostname || '-')
    setValue('osVersion', d.macosVersion ? `macOS ${d.macosVersion}` : '-')
    setValue('cpuModel', d.cpuLabel ? `${d.cpuLabel} · ${d.cpuCores} cores` : '-')
    setValue('memory', d.totalMemGB ? `${d.totalMemGB} GB` : '-')
    setValue('diskUsage', d.diskUsed && d.diskTotal ? `${d.diskUsed} of ${d.diskTotal} used` : '-')
    setValue('diskAvail', d.diskAvail ? `${d.diskAvail} free` : '-')
  })
}

/**
 * What the app calls itself.
 *
 * `app.getInfo()` is the bridge's answer and there is none in a browser, where
 * this page also renders. `0.0.0` is what the package answers with when there
 * is no bridge to ask, so it is not a version worth printing.
 */
function loadVersion(): void {
  void import('@stacksjs/desktop/browser')
    .then(({ app }) => app.getInfo())
    .then((info) => {
      if (info?.version && info.version !== '0.0.0')
        setValue('appVersion', `Version ${info.version}`)
      else
        setValue('appVersion', 'Running from source')
    })
    .catch(() => setValue('appVersion', 'Running from source'))
}

// ---------------------------------------------------------------------------
// The login item, which is the one switch with a real system side
// ---------------------------------------------------------------------------

/**
 * `nativeAutoLaunch` resolves false rather than throwing when there is no
 * bridge, and the *reported* state is what the switch shows — never the state
 * the user just asked for. A switch that slides to on when the write failed is
 * a lie the user only discovers at their next restart.
 */
async function syncOpenAtLogin(): Promise<void> {
  try {
    syncSwitch('openAtLogin', await nativeAutoLaunch.isEnabled())
  }
  catch {
    syncSwitch('openAtLogin', false)
  }
}

async function toggleOpenAtLogin(): Promise<void> {
  const control = document.querySelector<HTMLElement>('[data-switch="openAtLogin"]')
  const wanted = !(control?.hasAttribute('data-on') ?? false)
  setValue('loginError', '')

  try {
    if (wanted)
      await nativeAutoLaunch.enable()
    else
      await nativeAutoLaunch.disable()
  }
  catch {
    // Fall through to the read below, which is the only thing that decides
    // what the switch shows.
  }

  await syncOpenAtLogin()
  if ((control?.hasAttribute('data-on') ?? false) !== wanted)
    setValue('loginError', `Open at login could not be turned ${wanted ? 'on' : 'off'}. Change it in System Settings › General › Login Items.`)
}

/** Take the app out of the login items. Resolves to the reason it failed, or null. */
async function resetOpenAtLogin(): Promise<string | null> {
  try {
    if (await nativeAutoLaunch.isEnabled())
      await nativeAutoLaunch.disable()
    if (!await nativeAutoLaunch.isEnabled())
      return null
  }
  catch {
    // Reported below: either way the login item may still be there.
  }
  finally {
    await syncOpenAtLogin()
  }
  return 'Open at login could not be turned off. Remove SystemCleaner in System Settings › General › Login Items.'
}

async function resetAppPreferences(): Promise<string | null> {
  const saved = await post<AppPreferencesPayload & { error?: string }>('/app-preferences-save', { recordHistory: true, shareBugReports: false, historyDays: 0 })
  paintAppPreferences(saved)
  return saved?.success ? null : failure('Activity history and bug reports were not reset', saved)
}

/** Everything Settings can change, wherever it is stored. Resolves to what could not be put back. */
async function restoreDefaults(): Promise<string[]> {
  writeJson(PREFS_KEY, {})
  // Also applies the accent colour, which was just put back.
  setColorMode('system')
  paintAll()
  const results = await Promise.all([resetOpenAtLogin(), resetSchedule(), resetAppPreferences()])
  return results.filter((reason): reason is string => reason !== null)
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function paintAll(): void {
  syncSegmented('colorMode', currentColorMode())
  for (const key of Object.keys(PREF_DEFAULTS))
    syncSwitch(key, readPref(key))
  syncSwitch('analytics', false)
  const menuBarSelect = document.querySelector<HTMLSelectElement>('[data-select="menuBarStat"]')
  if (menuBarSelect) menuBarSelect.value = readMenuBarStat()
}

async function syncBiometricRow(): Promise<void> {
  const row = document.querySelector<HTMLElement>('[data-biometric-row]')
  if (!row) return
  try {
    const available = await biometric.isAvailable()
    row.hidden = !available
    if (!available) return
    const kind = await biometric.getBiometryType()
    const name = kind === 'faceID' ? 'Face ID' : kind === 'opticID' ? 'Optic ID' : 'Touch ID'
    const label = row.querySelector<HTMLElement>('[data-biometric-label]')
    if (label) label.textContent = `Require ${name} for permanent deletes`
  }
  catch {
    row.hidden = true
  }
}

async function syncNotificationPermission(): Promise<void> {
  const status = await getNotificationPermissionStatus()
  setValue('notificationPermission', formatNotificationPermissionStatus(status))
}

function loadPane(id: string): void {
  if (id === 'general') void syncOpenAtLogin()
  if (id === 'notifications') void syncNotificationPermission()
  if (id === 'cleaning') {
    loadAppPreferences()
    loadCleaningCounts()
    void syncBiometricRow()
  }
  if (id === 'privacy') loadAppPreferences()
  if (id === 'schedule') loadSchedule()
  if (id === 'storage' || id === 'about') loadMachine()
  if (id === 'about') loadVersion()
  if (id === 'software-update') document.dispatchEvent(new Event('systemcleaner:settings-software-update'))
}

function handleAction(action: string): void {
  if (action === 'addProtectedPath') {
    if (typeof window.nativeChooseFolder !== 'function') return
    void window.nativeChooseFolder('Choose a folder to protect from cleaning').then((picked) => {
      if (!picked) return
      setValue('protectedError', '')
      void post<{ success?: boolean, error?: string }>('/protect-path', { path: picked, reason: 'Protected in Settings' })
        .then((res) => {
          if (res?.success) {
            loadProtectedPaths()
            void sendNativeNotice('Folder protected', `${picked} will be skipped by cleaners.`, 'Settings')
          }
          else {
            setValue('protectedError', failure(`${picked} is not protected`, res))
          }
        })
    })
    return
  }
  if (action === 'resetPrefs') {
    void (async () => {
      const confirmed = typeof window.nativeConfirm === 'function'
        ? await window.nativeConfirm({
            title: 'Restore default settings?',
            message: 'The theme returns to Auto, Open at login and scheduled cleaning turn off, and every other option in Settings returns to its default. Your files, protected folders, kept cookies and cleanup history stay as they are.',
            confirmLabel: 'Restore Defaults',
            destructive: true,
            recoverable: true,
          })
        : true
      if (!confirmed) return
      setValue('resetError', '')
      const failed = await restoreDefaults()
      if (failed.length > 0)
        setValue('resetError', failed.join(' '))
      else
        void sendNativeNotice('Settings restored', 'Every setting is back to its default.', 'Settings')
    })()
    return
  }
  if (action === 'openSoftwareUpdate') {
    void post('/open-software-update')
    return
  }
  if (action === 'openFullDiskAccess') {
    void post('/open-privacy-settings')
    return
  }
  if (action === 'revealDataDir') {
    void post('/reveal-app-data')
    return
  }
  if (action === 'openNotificationSettings') {
    hapticSelection()
    void shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension').catch(() => {})
    return
  }
  if (action === 'test-notification') {
    const button = document.querySelector<HTMLButtonElement>('[data-action="test-notification"]')
    const hint = document.querySelector<HTMLElement>('[data-test-notification-status]')
    if (button?.disabled) return
    if (button) button.disabled = true
    if (hint) hint.textContent = 'Sending test notification…'
    void sendNativeNotice('SystemCleaner', 'Native macOS notifications are working.', 'Test Notification')
      .then((delivered) => {
        if (hint) {
          hint.textContent = delivered
            ? 'Notification sent. Check Notification Center if banners are silenced.'
            : 'macOS did not deliver the banner. Check System Settings › Notifications.'
        }
        void syncNotificationPermission()
      })
      .finally(() => {
        if (button) button.disabled = false
      })
  }
}

/**
 * Moving a window that has no titlebar.
 *
 * WebKit never implemented `-webkit-app-region: drag` — a WKWebView discards
 * the declaration outright, which is worse than not supporting it, because the
 * stylesheet then reads as though the window can be dragged while it cannot be
 * moved at all. `startDrag` hands the press to AppKit, which runs a real window
 * drag loop from it.
 *
 * The bands that drag are the toolbar row and the strip above the search
 * field: the two places this window has no content of its own, and the two
 * places the window buttons sit.
 */
function isDragSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element))
    return false
  // Anything you can press is not a handle, or the window would move whenever
  // a control was clicked and released a pixel off.
  if (target.closest('button, a, input, select, textarea, [role="button"]'))
    return false
  return !!target.closest('[data-window-drag]')
}

function wire(): void {
  document.addEventListener('mousedown', (event) => {
    if (event.button === 0 && isDragSurface(event.target))
      void nativeWindow.startDrag()
  })

  // Double-clicking a titlebar zooms the window, and this row is standing in
  // for one.
  document.addEventListener('dblclick', (event) => {
    if (isDragSurface(event.target))
      void nativeWindow.maximize()
  })

  // Delegated: the panes are in the document from the start, but the account
  // row and the alert row appear later, and a delegated listener cannot go
  // stale on either.
  document.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element))
      return

    const link = target.closest<HTMLElement>('[data-pane-link]')
    if (link) {
      goTo(link.getAttribute('data-pane-link') || '')
      return
    }

    if (target.closest('[data-history-back]')) {
      step(-1)
      return
    }
    if (target.closest('[data-history-forward]')) {
      step(1)
      return
    }

    const option = target.closest<HTMLElement>('[data-option]')
    if (option) {
      const value = option.getAttribute('data-value')
      if (option.getAttribute('data-option') === 'colorMode' && COLOR_MODES.includes(value as ColorMode)) {
        hapticSelection()
        setColorMode(value as ColorMode)
      }
      return
    }

    const toggle = target.closest<HTMLButtonElement>('[data-switch]')
    if (toggle && !toggle.disabled) {
      const id = toggle.getAttribute('data-switch') || ''
      const next = !toggle.hasAttribute('data-on')
      hapticSelection()

      if (id === 'openAtLogin') {
        void toggleOpenAtLogin()
      }
      else if (id === 'scheduleEnabled') {
        saveSchedule({ spec: { enabled: next } })
      }
      else if (id === 'scheduleIncludePrivacy') {
        saveSchedule({ includePrivacy: next })
      }
      else if (id === 'scheduleEmptyTrash') {
        saveSchedule({ emptyTrash: next })
      }
      else if (id === 'recordHistory') {
        saveAppPreferences({ recordHistory: next })
      }
      else if (id === 'shareBugReports') {
        saveAppPreferences({ shareBugReports: next })
      }
      else if (id in PREF_DEFAULTS) {
        writePref(id, next)
        syncSwitch(id, next)
        if (id === 'dockBadge' && !next) syncDockBadge(0)
        if (id === 'matchSystemAccent') void syncSystemAppearanceTraits()
      }
      return
    }

    const button = target.closest<HTMLElement>('[data-action]')
    if (button) {
      handleAction(button.getAttribute('data-action') || '')
      return
    }

    if (target.closest('[data-search-clear]')) {
      const input = document.querySelector<HTMLInputElement>('[data-search-input]')
      if (input) {
        input.value = ''
        applySearch('')
        input.focus()
      }
    }
  })

  document.addEventListener('change', (event) => {
    const target = event.target
    if (!(target instanceof HTMLSelectElement)) return
    const key = target.getAttribute('data-select')
    if (key === 'scheduleFrequency')
      saveSchedule({ spec: { frequency: target.value } })
    else if (key === 'menuBarStat') {
      hapticSelection()
      writePref('menuBarStat', target.value)
    }
    else if (key === 'historyDays') {
      void changeHistoryDays(target)
    }
  })

  const search = document.querySelector<HTMLInputElement>('[data-search-input]')
  search?.addEventListener('input', () => applySearch(search.value))

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (search && document.activeElement === search) {
        event.preventDefault()
        if (search.value) {
          search.value = ''
          applySearch('')
        }
        else {
          search.blur()
        }
        return
      }
      if (document.activeElement instanceof HTMLSelectElement)
        return
      event.preventDefault()
      void nativeWindow.close()
      return
    }

    if ((event.key === 'w' || event.key === 'W') && event.metaKey) {
      event.preventDefault()
      void nativeWindow.close()
      return
    }

    // Cmd+F is where a Mac user reaches for a search field they can already
    // see, and this one is not in a toolbar they can tab to.
    if ((event.key === 'f' || event.key === 'F') && event.metaKey) {
      event.preventDefault()
      search?.focus()
      search?.select()
    }
  })

  watchAppearance(mode => syncSegmented('colorMode', mode))
  paintAll()
  goTo(firstPane())

  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(SETTINGS_CHANNEL)
    channel.addEventListener('message', (event) => {
      if (event.data === 'software-update') goTo('software-update')
    })
  }

  const loadSidebar = () => {
    loadAccount()
    loadUpdateCount()
  }
  if (typeof window.requestIdleCallback === 'function')
    window.requestIdleCallback(loadSidebar, { timeout: 1200 })
  else setTimeout(loadSidebar, 200)

  window.setInterval(() => {
    if (!document.hidden) loadUpdateCount()
  }, 60_000)
}

if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', wire)
else
  wire()
