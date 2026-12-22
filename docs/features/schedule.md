---
title: Schedule
---

# Schedule

Cleans automatically, whether or not the app is open.

## Why launchd and not a timer

The app is not running at 3am. A `setInterval` inside the window only fires
while the window is open, which is exactly when the Clean button is already in
front of you.

So the schedule is a launch agent at
`~/Library/LaunchAgents/app.systemcleaner.schedule.plist`, and it invokes the
same agent binary the app already ships with a `--run-schedule` flag. There is
no second binary to build and sign, and the unattended run executes the same
code the window does.

If your Mac is asleep at the appointed time, launchd runs the job when it next
wakes rather than skipping the week.

## What can be scheduled

Only clean targets marked **safe**. The ones Quick Clean flags as *caution*,
such as iPhone backups, Docker data, Mail attachments, chat transcripts and
downloaded models, hold content nothing rebuilds. They cannot be scheduled, and
a schedule saved before a target was flagged skips it.

A scheduled run deletes for good. Nothing it removes goes to the Trash. It skips
your protected paths, and folders that hold files tracked by git.

Two extras sit above the target list:

- **Clear browser caches and history.** This takes caches, history, download
  lists and service workers, plus the `.DS_Store` files in your home folder.
  Cookies, sessions, and logins are never touched by a scheduled run. A clean
  that signed you out of everything while you slept would be uninstalled the
  same morning.
- **Empty the Trash.** Off by default. It takes everything in the Trash at the
  end of the run, including files you put there yourself.

Saving with nothing selected removes the launch agent rather than scheduling an
empty run.

## Seeing what happened

The screen reports launchd's state, not just the saved settings, so a plist
deleted by hand cannot leave the app claiming a clean is scheduled.

Each run appends to `~/Library/Logs/SystemCleaner/schedule.log`, shown at the
bottom of the screen, and is recorded in the same cleanup history that feeds
**Reclaimed all time**.

**Run Now** does exactly what the schedule would do, immediately.
