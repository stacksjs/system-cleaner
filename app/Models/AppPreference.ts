import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * The Settings switches the agent has to act on itself.
 *
 * Most of Settings lives in the window's localStorage, which the main window,
 * the menu bar popover and Settings share. The agent cannot read it, and
 * neither can the scheduled clean launchd starts at 3am with no window at all.
 * A switch whose effect happens inside the agent is stored here instead, and
 * Settings reads and writes it over `/api/app-preferences`.
 *
 * One row, rewritten in place, for the same reason as [CleanSchedule]. No
 * `useApi`, for the same reason as [CleanupRun].
 */
export default defineModel({
  name: 'AppPreference',
  table: 'app_preferences',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  attributes: {
    /** Record app activity and measured cleanups in local history. */
    recordHistory: {
      order: 1,
      fillable: true,
      default: true,
      validation: {
        rule: schema.boolean(),
      },
      factory: () => true,
    },
    /** Opt-in sharing of anonymized crash and failure reports with BugHQ. */
    shareBugReports: {
      order: 2,
      fillable: true,
      default: false,
      validation: {
        rule: schema.boolean(),
      },
      factory: () => false,
    },
    /** Days of app activity to keep. 0 keeps it all. */
    historyDays: {
      order: 3,
      fillable: true,
      default: 0,
      validation: {
        rule: schema.number().min(0),
      },
      factory: () => 0,
    },
  },
} as const)
