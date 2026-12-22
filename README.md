# SystemCleaner

A macOS system cleaner and performance manager that currently only runs on your Mac.

It finds what is filling your disk, removes what is safe to remove, and tells
you the truth about the difference. Nothing is uploaded, no account is required,
and every destructive action is reviewable before it happens.

![SystemCleaner dashboard](./public/images/showcase/dashboard-dark.png)

## What it does

| | |
|---|---|
| **Dashboard** | A health score from CPU, memory, disk space and startup items, with the top processes and what needs attention. |
| **Quick Clean** | 260+ known cache, log and temporary-file locations, sized and listed before anything is removed. The few that nothing rebuilds, such as iPhone backups and Docker data, are marked and left out of Select All Safe. |
| **Applications** | Everything installed, sized against the volume it sits on, and removable *with* the preferences, caches, containers, launch agents and receipts dragging it to the Trash leaves behind — plus the leftovers of apps you removed years ago. |
| **Privacy** | Clears history, cookies, downloads, sessions and autofill across every browser, with a keep-list so a clear does not sign you out of the sites you use. |
| **Duplicates** | Finds files that are identical byte for byte — verified by a full content hash, not a guess — and keeps one of each. |
| **Large Files** | The biggest items on the disk, with bulk selection, Trash-first deletion and a permanent protect list. |
| **Disk Usage** | An interactive sunburst of where the space actually went, scanned off-process so the window never blocks. |
| **Maintenance** | Rebuilds the caches and restarts the services behind stuck menus, wrong fonts, blank previews and broken Open With lists. |
| **Schedule** | Automatic cleaning on a launchd agent, so it runs whether or not the app is open — and catches up after sleep instead of skipping. |
| **Startup Items** | Every launch agent and daemon that runs at login, separated by scope, with disable and remove. |
| **Extensions** | Browser add-ons across Chrome, Edge, Brave, Arc and Firefox profiles, with sizes, permission counts and removal — saying plainly which ones a sync account can bring back. |
| **Processes** | Live CPU and memory per process, with guarded termination. |
| **Updates** | macOS, Homebrew, Pantry and desktop app updates in one non-blocking queue. |
| **System** | Every installed app by size, and the volume readout behind the numbers. |

## Install

Download the latest signed build from
[Releases](https://github.com/stacksjs/system-cleaner/releases/latest).

Requires **macOS 15 Sequoia or later** on **Apple silicon**.

## Privacy

There is no telemetry and no account.

The interface is a local web view talking to an agent bound to `127.0.0.1`,
started by the app and stopped with it. Cleanup history and your protected-path
and cookie keep-lists live in a SQLite database under
`~/Library/Application Support/SystemCleaner/`. Scan results are never uploaded.

The app goes online for these things, and only the first happens on its own:

- Once a day it checks GitHub for a new version of itself. Turn that off in
  Settings, under General.
- Checking and installing other updates, which asks Apple, the App Store,
  Homebrew and Pantry when you open Updates or Installed Apps.
- Downloading a new version of SystemCleaner, when you ask for it.
- The VPN, when you set it up and connect.
- Bug reports, which are off unless you turn them on or choose to share one
  after a cleanup fails.

## Safety

Every delete goes through the same gate, whichever screen asked for it:

- Paths outside your home folder and `/Applications` are refused.
- Sensitive directories and files — `.ssh`, `.gnupg`, `.aws`, `.kube`,
  Keychains, `.env`, private keys — are refused even when a request names them
  directly.
- Symlinks are never followed.
- Anything on your protected list is refused.
- Your own files and apps go to the Trash by default, and stay recoverable from
  Finder. Quick Clean, Privacy, browser extensions and scheduled cleans delete
  for good.

Results are reported as three separate outcomes — *removed*, *skipped* and
*failed* — because "we refused this on purpose" and "the filesystem said no"
mean different things.

## Command line

The same engines are available without the app:

```bash
bun run cli --help
```

| Command | |
|---|---|
| `scan` | Summarize system health and reclaimable space |
| `check` | Check FileVault, the firewall, SIP, disk, memory and updates |
| `monitor` | Show live CPU, GPU, memory, disk and network figures |
| `disk [path]` | Show where the space in a folder went |
| `large-files [path]` | List the biggest files; `--delete` lets you pick some for the Trash |
| `duplicates [path]` | List identical files; `--delete` moves the extra copies to the Trash and keeps one |
| `clean` | Clear cache, log and temporary-file targets |
| `purge` | Delete build output such as `node_modules` from project folders |
| `installer` | List `.dmg`, `.pkg`, `.iso` and `.xip` files and move the ones you pick to the Trash |
| `leftovers` | List data from apps that are gone; `--delete` moves it to the Trash |
| `uninstall [app]` | Move an app and its remnants to the Trash |
| `privacy` | List browser and system traces; `--clear` removes them for good |
| `startup` | List what starts at login; change it with `--disable`, `--enable` or `--remove` |
| `snapshots` | List local snapshots; `--delete` removes Time Machine ones for good |
| `optimize` | Run macOS maintenance tasks |
| `touchid` | Turn Touch ID for `sudo` on or off |

## Development

Requires Bun >= 1.3.0 and SQLite >= 3.47.2.

```bash
bun install
bun run dev
```

Build the signed `.dmg`:

```bash
./buddy build
```

Before opening a pull request:

```bash
./buddy lint && ./buddy typecheck && ./buddy test
```

### Repository layout

| Path | |
|---|---|
| `packages/core` | Shared primitives: path safety, `exec`, plists, app bundles, formatting |
| `packages/clean` | Clean targets, browser data, orphans, maintenance tasks, the schedule agent |
| `packages/disk` | Disk walking, large files, duplicates, Trash, secure erase |
| `packages/monitor` | CPU, memory, disk I/O, network, GPU, battery, processes, health score |
| `packages/uninstall` | App discovery, remnant search, removal, startup items |
| `packages/cli` | The `system-cleaner` command |
| `app/` | Application code: models, workers, desktop launcher and agent, support modules |
| `routes/api.ts` | The local control plane, registered only when running as the agent |
| `resources/` | stx views, components and layouts for both the app and the marketing site |
| `docs/` | The documentation site |

### How the desktop app is put together

`./buddy build` produces the `.app` and `.dmg`. The bundle carries a prerendered
UI, the Craft webview runtime, and three binaries this project compiles:

- **`SystemCleaner`** — the launcher, which starts the agent and opens the
  window.
- **`system-cleaner-agent`** — the HTTP server, compiled from
  `app/Desktop/server.ts`. It imports `routes/api.ts` directly, so the shipped
  app and `buddy dev` serve byte-identical handlers and cannot drift.
- **`system-cleaner-scan`** — the disk walker, run as a child process. Off-process
  rather than off-thread because a scan wedged in a blocking `readdir` can be
  killed, and a `Worker` cannot.

The UI ships as prerendered HTML, so **nothing machine-specific may come from a
`<script server>` block on an app view** — whatever a server script computes is
frozen at build time and would describe the build machine forever. Host facts
travel over the API and are bound client-side.

See [`docs/guide/desktop-app.md`](./docs/guide/desktop-app.md) for the full
build pipeline.

## Documentation

- [Guide](./docs/guide/index.md) — installation, usage, the desktop build
- [Features](./docs/features/index.md) — one page per screen

## Contributing

Conventional commit messages (`fix:`, `feat:`, `chore:`, …). Lint with
**pickier**, never eslint directly. See [`AGENTS.md`](./AGENTS.md) for the
project conventions, including the three `x-data` rules that are each there
because a screen once rendered every binding empty with nothing in the console.
