import { extraCopyBytes } from '../lib/duplicate-totals'
import { aboutSize, errorText, filterNote, formatMeasured, formatSize, homePath, newRunId, postJson } from '../lib/page-helpers'

/** Small helpers every screen's `x-data` and script block can call by name. */
Object.assign(window, { aboutSize, errorText, extraCopyBytes, filterNote, formatMeasured, formatSize, homePath, newRunId, postJson })
