---
title: Installation
---

# Installation

## The app

Download the `.dmg` from the [latest release][releases], open it, and drag
SystemCleaner to Applications.

On first launch macOS asks for the access the app needs — Desktop, Documents,
and Downloads for scanning, and Finder automation so deletions go to the Trash
rather than being permanent. Each prompt explains what it is for. Granting Full
Disk Access in **System Settings → Privacy & Security** lets the app see
`~/Library` caches and login items, which is where most reclaimable space is.

Your files and scan results stay on the machine. The app runs its own server on
`127.0.0.1` and stores its history in
`~/Library/Application Support/SystemCleaner/`. Once a day it checks GitHub for a
new version, which you can turn off in **Settings → General**.

## The CLI

The release also carries a standalone `system-cleaner` binary:

```bash
curl -L -o system-cleaner.zip \
  https://github.com/stacksjs/system-cleaner/releases/latest/download/system-cleaner-darwin-arm64.zip
unzip system-cleaner.zip
sudo mv system-cleaner-darwin-arm64 /usr/local/bin/system-cleaner
system-cleaner --help
```

| Command | What it does |
|---|---|
| `scan` | Summarizes system health and reclaimable space |
| `check` | Checks FileVault, the firewall, SIP, Gatekeeper, disk, memory and updates |
| `monitor` | Shows live CPU, memory, disk and network figures |
| `disk [path]` | Shows where the space in a folder went |
| `large-files [path]` | Lists the biggest files; `--delete` lets you pick some for the Trash |
| `duplicates [path]` | Lists identical files; `--delete` moves the extra copies to the Trash and always keeps one |
| `clean` | Clears caches, logs and temporary files |
| `purge` | Deletes build output such as `node_modules` from project folders |
| `installer` | Finds `.dmg`, `.pkg`, `.iso` and `.xip` files and moves them to the Trash |
| `leftovers` | Lists data from apps that are gone; `--delete` moves it to the Trash |
| `uninstall [app]` | Moves an app and its files to the Trash; `--permanent` deletes them instead |
| `privacy` | Lists browser and system traces; `--clear` removes them permanently |
| `startup` | Lists what starts at login; change it with `--disable`, `--enable` or `--remove` |
| `snapshots` | Lists local snapshots; `--delete` removes the Time Machine ones permanently |
| `optimize` | Runs maintenance tasks |
| `touchid` | Turns on Touch ID for `sudo` |

`large-files`, `duplicates`, `leftovers`, `privacy`, `startup` and `snapshots`
only list until you pass one of the options above, and then ask before changing
anything. In a script, add `--yes` to confirm. `large-files` has no `--yes`,
because each file has to be picked by hand. `optimize --all` leaves the
Spotlight index alone in a script unless you add `--rebuild-spotlight`.

With `--json`, a command prints one JSON document and nothing else. If it
fails, that document is `{ "error": "..." }` and the exit code is not zero.
`purge --json` and `installer --json` only list what they found.

The commands that delete files follow the **Protected Paths** list you set in
the app and add what they did to its history. If the app has never been opened,
there is no list to follow. If the list cannot be read, nothing is deleted. Set
`SYSTEM_CLEANER_DB` to use a database somewhere else.

Apple silicon only. The CLI reads `~/Library`, `/Applications`, and `df` output,
so there is nothing for a Linux or Windows build to do.

## From source

```bash
git clone https://github.com/stacksjs/system-cleaner
cd system-cleaner
bun install
./buddy migrate      # creates database/stacks.sqlite from app/Models
bun run dev          # the app, in a native window
```

To produce the bundle yourself, see [Desktop App](/guide/desktop-app).

[releases]: https://github.com/stacksjs/system-cleaner/releases/latest
