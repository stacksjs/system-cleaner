/**
 * Pure range calculation for Shift+click checkbox selection in tables.
 *
 * Returns the checkboxes between `anchor` and `target` (inclusive of `anchor`,
 * exclusive of `target`, whose browser click already flipped it) whose
 * `checked` state differs from `desiredState`.
 */
export function computeCheckboxRange<T extends { checked: boolean, disabled?: boolean }>(
  orderedVisibleBoxes: readonly T[],
  anchor: T | null | undefined,
  target: T,
  desiredState: boolean,
): T[] {
  if (!anchor || anchor === target)
    return []
  const start = orderedVisibleBoxes.indexOf(anchor)
  const end = orderedVisibleBoxes.indexOf(target)
  if (start === -1 || end === -1)
    return []
  const lo = Math.min(start, end)
  const hi = Math.max(start, end)
  const toToggle: T[] = []
  for (let i = lo; i <= hi; i++) {
    const box = orderedVisibleBoxes[i]
    if (!box || box === target || box.disabled)
      continue
    if (box.checked !== desiredState)
      toToggle.push(box)
  }
  return toToggle
}

function isBoxVisible(input: HTMLInputElement): boolean {
  if (input.disabled) return false
  if (input.hidden) return false
  const row = input.closest('tr')
  if (row) {
    if (row.hidden || row.getAttribute('aria-hidden') === 'true')
      return false
    const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(row) : null
    if (style && (style.display === 'none' || style.visibility === 'hidden'))
      return false
  }
  return input.offsetParent !== null
}

/**
 * Enable native macOS-style Shift+click range selection across every table
 * checkbox (`tbody input[type="checkbox"].check`) in the app, firing real
 * clicks on intermediate rows so STX/x-data reactive state stays in sync.
 */
export function installShiftClickSelection(): () => void {
  let anchors = new WeakMap<HTMLTableElement, HTMLInputElement>()
  let applyingRange = false

  const onClick = (event: MouseEvent): void => {
    if (applyingRange) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.type !== 'checkbox' || target.disabled) return
    const tbody = target.closest('tbody')
    const table = tbody?.closest('table')
    if (!tbody || !table) return

    if (event.shiftKey) {
      const prevAnchor = anchors.get(table)
      if (prevAnchor && prevAnchor.isConnected && prevAnchor !== target) {
        const visibleBoxes = Array.from(tbody.querySelectorAll<HTMLInputElement>('input[type="checkbox"].check:not(:disabled)'))
          .filter(isBoxVisible)
        const desired = target.checked
        const toToggle = computeCheckboxRange(visibleBoxes, prevAnchor, target, desired)
        if (toToggle.length > 0) {
          window.getSelection?.()?.removeAllRanges()
          applyingRange = true
          try {
            for (const box of toToggle) {
              if (box.checked !== desired)
                box.click()
            }
          }
          finally {
            applyingRange = false
          }
        }
        else if (visibleBoxes.includes(prevAnchor) && visibleBoxes.includes(target)) {
          window.getSelection?.()?.removeAllRanges()
        }
      }
    }

    anchors.set(table, target)
  }

  const onNavigate = (): void => {
    anchors = new WeakMap<HTMLTableElement, HTMLInputElement>()
  }

  document.addEventListener('click', onClick, true)
  window.addEventListener('stx:navigate', onNavigate)

  return () => {
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('stx:navigate', onNavigate)
  }
}
