---
title: "SystemCleaner 1.0: Opening up our Mac cleaner"
description: "We built SystemCleaner because our own Macs kept filling up with hundreds of gigabytes of Zig, Rust, JS, and PHP build junk. Today we are opening it up to the public with version 1.2.0."
date: 2026-12-03
author: Chris Breuer
authorBio: Creator of Stacks and SystemCleaner. Building native Mac tools and TypeScript software in the open.
image: /images/blog/introducing-system-cleaner-cover.jpg
tags:
  - macOS
  - Developer Tools
  - Open Source
  - SystemCleaner
featured: true
---

We built SystemCleaner for ourselves first, and we have been running it on our own Macs for months. Today is the first time we are opening it up to everyone else.

On GitHub Releases, today's tag is `v1.2.0` rather than `v1.0.0`. The earlier `0.x`, `1.0`, and `1.1` builds were internal releases while we used the app every day, caught edge cases on real disks, and hardened the deletion safety rules. Version `1.2.0` is what we are calling SystemCleaner 1.0 publicly: signed, notarized, free, and open source.

![SystemCleaner overview showing disk space, cleanup targets, startup items, updates, and privacy status](/images/showcase/overview.jpg)

## Why we needed it ourselves

If you write software across a few ecosystems today, your SSD fills up fast and rarely explains where the space went.

Between Zig, Rust, JavaScript/TypeScript, and PHP, every repository pulls down large dependency trees and writes heavy build caches. A few checkouts leave behind `node_modules`, Cargo `target/` folders, `.zig-cache` and `zig-out`, Composer caches and `vendor/`, plus Xcode `DerivedData` and package manager stores. It does not take long before hundreds of gigabytes of rebuildable dev junk sit on disk and macOS starts warning that you are out of storage.

We were running out of disk space often enough that clearing caches by hand got old. Shell one-liners work until you delete the wrong folder or forget to run them for a month. What we wanted was automation that cleans rebuildable junk on a schedule, paired with a Mac UI that actually feels nice to open and shows every path and byte count before anything is removed.

Credit where it is due: [CleanMyMac](https://macpaw.com/cleanmymac) was a real inspiration here. CleanMyMac proved that a Mac cleaning and maintenance app does not have to look like an old utility panel or hide behind cryptic flags. We wanted that same clarity and visual polish in an open-source app built for developer machines, with no subscription, no account, and nothing leaving the Mac.

## Automation with a clear Mac UI

SystemCleaner is built with [Stacks](https://stacksjs.com), `stx`, and Craft. Every scan runs locally against a loopback agent started and stopped by the app, and cleanup history, protected paths, and browser cookie keep-lists stay in SQLite under `~/Library/Application Support/SystemCleaner/`.

![Quick Clean sizing cache, log, and developer build targets before removal](/images/showcase/cleanup.jpg)

Here is how we use it day to day:

- Quick Clean knows over 260 cache, log, and developer toolchain locations across Zig (`~/.cache/zig`, ZLS cache), Rust (Cargo registry, crate sources, git cache), JavaScript and TypeScript (Bun, npm, Yarn, pnpm, Deno, Vite, Turborepo), PHP (Composer cache), Xcode, Go, Python, and Docker. Each target is sized first so you see what is actually worth clearing.
- Disk Usage draws an interactive sunburst of where space went across your drive, and flags heavy build directories like `node_modules`, `target/`, `.zig-cache`, and `zig-out` across project folders so you can reclaim gigabytes without touching source code.
- Schedule runs automated cleanups on a macOS `launchd` agent whether or not the app window is open, catches up after sleep instead of skipping runs, and sends native macOS notifications when a sweep finishes.
- Safety rules sit in front of every delete: your own files and apps go to the Trash by default, caches are deleted for good only after you pick them or schedule them, symlinks are never followed, and sensitive paths like `.ssh`, `.gnupg`, `.aws`, `.kube`, Keychains, and `.env` files are always refused.

## More than dev caches

Once the core engine was in place, we added the rest of the Mac maintenance tools we kept reaching for:

- Applications lists every installed app by size, removes an app along with its leftover preferences, caches, containers, and launch agents, and finds remnants left behind by apps you dragged to the Trash years ago.
- Large Files and Duplicates find your biggest files and byte-for-byte duplicate copies verified by full content hash, with a protect list for anything you never want touched.
- Startup Items, Live Processes, Maintenance, and Browser Extensions let you trim login agents, inspect CPU and memory usage, rebuild stuck macOS caches, and check browser add-ons across Chrome, Edge, Brave, Arc, and Firefox.
- Privacy clears browser history, cookies, and sessions while respecting a keep-list so you stay signed in to the sites you use.
- Updates checks macOS, Homebrew, Pantry, and desktop app updates in one place.
- The same engine ships as a CLI (`clean`, `purge`, `disk`, `scan`, `uninstall`, `monitor`, `optimize`) when you would rather run a sweep from the terminal.

## How to try it

SystemCleaner requires macOS 15 Sequoia or later on an Apple silicon Mac.

Download the signed and notarized disk image from the [latest GitHub release](https://github.com/stacksjs/system-cleaner/releases/latest), open the `.dmg`, and drag SystemCleaner into Applications. Software Update inside Settings checks for new versions so you can update in place when we ship improvements.

The source is open at [github.com/stacksjs/system-cleaner](https://github.com/stacksjs/system-cleaner). If you spot a toolchain cache we missed or run into an edge case on your machine, open an issue on GitHub.

Chris
