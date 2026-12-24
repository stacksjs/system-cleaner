/**
 * Icon classes that only ever reach the DOM through a `:class` binding.
 *
 * Clean targets, disk categories, browser profiles, and startup vendors all
 * carry their glyph as data, so Crosswind's content scanner never sees the
 * class in a template and purges it. The row then renders a blank gap where
 * the icon should be. Listing them here safelists the utilities.
 *
 * Keep this in step with:
 *   - `packages/clean/src/categories.ts`   (CATEGORY_ICONS)
 *   - `packages/clean/src/browser.ts`      (browserIcon)
 *   - `packages/disk/src/categories.ts`    (FILE_CATEGORIES)
 *   - `packages/uninstall/src/discover.ts` (VENDOR_MAP)
 *   - `packages/uninstall/src/remnants.ts`  (REMNANT_PRESENTATION)
 *   - `packages/clean/src/maintenance.ts`   (MAINTENANCE_TASKS)
 *   - `resources/scripts/hub-metrics.ts`    (section-page panel rows)
 *   - `resources/scripts/platform-gate.ts`  (the App Store home folder panel)
 *
 * `tests/runtime-icons.test.ts` fails if any of those ship a class that is
 * missing from this list.
 */
export const RUNTIME_ICON_CLASSES: string[] = [
  // Windows maintenance tasks. The stylesheet is built once and shipped to
  // both platforms, so this list has to cover every platform's glyphs rather
  // than the running one's.
  'i-f7-checkmark-shield-fill',
  'i-f7-speedometer',
  // Clean-target categories
  'i-f7-archivebox-fill',
  'i-f7-doc-text-fill',
  'i-f7-globe',
  'i-f7-chevron-left-slash-chevron-right',
  'i-f7-cube-box-fill',
  'i-f7-app-fill',
  'i-f7-desktopcomputer',
  'i-f7-trash-fill',

  // Disk file categories
  'i-f7-largecircle-fill-circle',
  'i-f7-film-fill',
  'i-f7-music-note-2',
  'i-f7-photo-fill',
  'i-f7-doc-fill',
  'i-f7-tray-2-fill',
  'i-f7-hammer-fill',
  'i-f7-folder-fill',

  // Browser profiles
  'i-f7-flame-fill',
  'i-f7-compass-fill',
  'i-f7-shield-lefthalf-fill',
  'i-f7-circle-grid-hex-fill',

  // Startup vendors
  'i-f7-logo-apple',
  'i-f7-logo-windows',
  'i-f7-logo-google',
  'i-f7-logo-github',
  'i-f7-paintbrush-fill',
  'i-f7-cube-fill',
  'i-f7-wrench-fill',
  'i-f7-number',
  'i-f7-videocam-fill',
  'i-f7-lock-fill',
  'i-f7-bolt-fill',
  'i-f7-gamecontroller-fill',
  'i-f7-list-bullet',
  'i-f7-gear-alt-fill',

  // Uninstaller remnant kinds
  'i-f7-macwindow',
  'i-f7-doc-checkmark-fill',

  // Maintenance tasks
  'i-f7-textformat',
  'i-f7-eye-fill',
  'i-f7-doc-chart-fill',
  'i-f7-lock-shield-fill',
  'i-f7-wifi',
  'i-f7-antenna-radiowaves-left-right',
  'i-f7-search',
  'i-f7-calendar',
  'i-f7-memories',
  'i-f7-power',

  // Toast states, bound by `:class` from the toast type
  'i-f7-checkmark-alt-circle-fill',
  'i-f7-xmark-circle-fill',
  'i-f7-exclamationmark-triangle-fill',

  // Section-page panels, drawn by `resources/scripts/hub-metrics.ts` after
  // the page loads, so no template ever names them.
  'i-f7-arrow-down-circle-fill',
  'i-f7-chart-bar-alt-fill',
  'i-f7-chart-pie-fill',
  'i-f7-clock-fill',
  'i-f7-doc-on-doc-fill',
  'i-f7-eye-slash-fill',
  'i-f7-photo-on-rectangle',
  'i-f7-sparkles',
  'i-f7-square-on-square',
  'i-f7-square-stack-3d-up-fill',
  'i-f7-tray-fill',
  'i-f7-xmark-square-fill',
  'i-f7-chevron-right',
  // The App Store edition's home folder panel and Overview banner, which
  // platform-gate.ts writes into the page at runtime.
  'i-f7-folder-badge-person-crop',

  // AI Sessions row in the section panels
  'i-f7-chat-bubble-2-fill',
]
