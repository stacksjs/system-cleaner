---
title: AI Sessions
---

# AI Sessions

Coding agents keep every chat, and the folders they worked in. This screen lists
that data for Codex, Claude Code, Cursor, Gemini CLI and Copilot CLI, and deletes
as much of it as you choose.

## Deleting

- **Delete All** takes everything listed, for every tool.
- Each tool has its own **Delete All**, and each kind of data its own **Delete**.
- **Delete sessions last used** sets how long ago something must have been used
  before any of these buttons takes it: any time, or over 7, 14, 30 or 90 days
  ago. Each choice shows how much it would delete.

The age is checked again when you delete, so a session you went back to after the
scan stays. **Show** lists the sessions of one kind with their project and when
each was last used, and **Reveal** opens one in Finder. **Stop** ends a long
deletion after the items it is working on.

Data is deleted for good unless you pick **Move to Trash**. Items in the Trash
still take up space until you empty it. A deleted chat cannot be resumed.

## What is kept

Sign-ins, settings, skills and Claude Code's project memory are never listed.
These are listed, and refused with the reason:

- a session that is open, or was used in the last 10 minutes
- a work folder with a Git repository inside
- a Codex database while Codex is running
- anything on your protected list

Everything is checked again at the moment of deletion.

Codex's own Git worktrees are on the **Disk Usage** screen, which checks each one
for work that has not been pushed.
