# Changelog

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.5.0...v1.5.1)

## ✨ Features

- **marketing**: surface Windows and Linux releases in download and FAQ copy ([e388f98](https://github.com/stacksjs/system-cleaner/commit/e388f98)) _(by glennmichael123)_
- **windows**: support Ctrl shortcuts and Windows copy in desktop UI ([c880ad5](https://github.com/stacksjs/system-cleaner/commit/c880ad5)) _(by glennmichael123)_
- **windows**: add cross-platform UI vocabulary and shortcut adapter ([29e65fb](https://github.com/stacksjs/system-cleaner/commit/29e65fb)) _(by glennmichael123)_

## Contributors

- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.4.4...v1.5.0)

## ✨ Features

- **windows**: add Windows Protection adapters and VPN platform guard ([99f2e9c](https://github.com/stacksjs/system-cleaner/commit/99f2e9c)) _(by glennmichael123)_
- **windows**: add Task Scheduler backend and cross-platform job runner ([8e431b5](https://github.com/stacksjs/system-cleaner/commit/8e431b5)) _(by glennmichael123)_
- **windows**: add Windows tool PATH and uninstaller path helpers ([9d1d396](https://github.com/stacksjs/system-cleaner/commit/9d1d396)) _(by glennmichael123)_
- **windows**: add Windows route validation and system openers ([73689fe](https://github.com/stacksjs/system-cleaner/commit/73689fe)) _(by glennmichael123)_
- **uninstall**: support removing Windows startup items ([b394cea](https://github.com/stacksjs/system-cleaner/commit/b394cea)) _(by glennmichael123)_
- **update**: support Windows self-update platform lookup and zip swap ([4977cb3](https://github.com/stacksjs/system-cleaner/commit/4977cb3)) _(by glennmichael123)_
- **marketing**: update landing page views and tests for Mac app ([1b68cb2](https://github.com/stacksjs/system-cleaner/commit/1b68cb2)) _(by glennmichael123)_
- **marketing**: switch home data and styles to native Mac app ([a885b19](https://github.com/stacksjs/system-cleaner/commit/a885b19)) _(by glennmichael123)_
- **ai-sessions**: say plainly that the age filter is by last use ([bec09bb](https://github.com/stacksjs/system-cleaner/commit/bec09bb)) _(by Chris)_
- **marketing**: redesign landing page with Rex-style cinema bento layout ([b185772](https://github.com/stacksjs/system-cleaner/commit/b185772)) _(by glennmichael123)_ ([#39](https://github.com/stacksjs/system-cleaner/issues/39))

## 🐛 Bug Fixes

- **windows**: require drive-qualified paths and pin darwin VPN asset in tests ([ddaa010](https://github.com/stacksjs/system-cleaner/commit/ddaa010)) _(by glennmichael123)_
- **release**: assemble multi-platform update.json for macOS and Windows ([510f387](https://github.com/stacksjs/system-cleaner/commit/510f387)) _(by glennmichael123)_
- **ui**: count one item and one day correctly ([658ee01](https://github.com/stacksjs/system-cleaner/commit/658ee01)) _(by Chris)_
- **cli**: do not call a failed macOS update check up to date ([af1a3bc](https://github.com/stacksjs/system-cleaner/commit/af1a3bc)) _(by Chris)_
- **safety**: refuse to delete more kinds of key and password file ([b920606](https://github.com/stacksjs/system-cleaner/commit/b920606)) _(by Chris)_
- **ui**: review an app dropped on any screen ([0f6da13](https://github.com/stacksjs/system-cleaner/commit/0f6da13)) _(by Chris)_
- **settings**: label the folder picker Protect when protecting a folder ([5163e0d](https://github.com/stacksjs/system-cleaner/commit/5163e0d)) _(by Chris)_
- **settings**: ask for the password when Touch ID is out of reach ([03c3dee](https://github.com/stacksjs/system-cleaner/commit/03c3dee)) _(by Chris)_
- **security**: scan external drives, and never invent a perfect score ([62aa335](https://github.com/stacksjs/system-cleaner/commit/62aa335)) _(by Chris)_
- **duplicates**: keep confirmed copies when a scan runs out of time ([51a80f9](https://github.com/stacksjs/system-cleaner/commit/51a80f9)) _(by Chris)_
- **similar**: only group pictures that match the one being kept ([7bf1ae8](https://github.com/stacksjs/system-cleaner/commit/7bf1ae8)) _(by Chris)_
- **startup**: do not leave a removed agent disabled for good ([77f0e57](https://github.com/stacksjs/system-cleaner/commit/77f0e57)) _(by Chris)_
- **apps**: list apps that suites keep in their own folder ([0359f35](https://github.com/stacksjs/system-cleaner/commit/0359f35)) _(by Chris)_
- **extensions**: respect protected paths and show the right version ([28e791a](https://github.com/stacksjs/system-cleaner/commit/28e791a)) _(by Chris)_
- **privacy**: clear browser data from where browsers keep it now ([fa643d3](https://github.com/stacksjs/system-cleaner/commit/fa643d3)) _(by Chris)_

## Contributors

- _Chris_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.4.3...v1.4.4)

## ✨ Features

- **cleanup**: add an AI Sessions screen ([917ddb0](https://github.com/stacksjs/system-cleaner/commit/917ddb0)) _(by Chris)_

## 🐛 Bug Fixes

- **ci,ui**: fix Windows test failures and polish AI Sessions screen ([36030cd](https://github.com/stacksjs/system-cleaner/commit/36030cd)) _(by glennmichael123)_
- **activity**: do not list a bug report that was never sent as failed ([b6a066d](https://github.com/stacksjs/system-cleaner/commit/b6a066d)) _(by Chris)_
- **ui**: add space between paired buttons in table rows ([fa81347](https://github.com/stacksjs/system-cleaner/commit/fa81347)) _(by Chris)_
- **a11y**: label the search fields, hour picker and command palette ([52bf790](https://github.com/stacksjs/system-cleaner/commit/52bf790)) _(by Chris)_
- **maintenance**: say when the task list could not load ([e5afa42](https://github.com/stacksjs/system-cleaner/commit/e5afa42)) _(by Chris)_
- **cleanup**: clean the folders inside one that was refused ([33d4405](https://github.com/stacksjs/system-cleaner/commit/33d4405)) _(by Chris)_
- **cache**: drop figures a clean or protection change made stale ([5b42d29](https://github.com/stacksjs/system-cleaner/commit/5b42d29)) _(by Chris)_
- **cli**: fail clean on an unknown category or a failed target ([60eed80](https://github.com/stacksjs/system-cleaner/commit/60eed80)) _(by Chris)_
- **clean**: stop reporting unfinished work as done ([f93a9d0](https://github.com/stacksjs/system-cleaner/commit/f93a9d0)) _(by Chris)_
- **clean**: respect protected paths in every cleaner ([dfa60fe](https://github.com/stacksjs/system-cleaner/commit/dfa60fe)) _(by Chris)_
- **privacy**: clear Terminal's per-window shell history too ([3be9f20](https://github.com/stacksjs/system-cleaner/commit/3be9f20)) _(by Chris)_
- **clean**: keep Claude Code and Codex sessions that are in use ([afe051f](https://github.com/stacksjs/system-cleaner/commit/afe051f)) _(by Chris)_

## ✅ Tests

- **clean**: retry the disk-wide free space measurement ([320d3f3](https://github.com/stacksjs/system-cleaner/commit/320d3f3)) _(by Chris)_

## Contributors

- _Chris_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.4.2...v1.4.3)

## 🐛 Bug Fixes

- **splash**: float splash solo during warmup and allow file:// CORP on /__warmup ([239ddb3](https://github.com/stacksjs/system-cleaner/commit/239ddb3)) _(by glennmichael123)_

## Contributors

- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.4.1...v1.4.2)

## 🐛 Bug Fixes

- **desktop**: probe Craft flags once and start warmup after /__health ([d94169a](https://github.com/stacksjs/system-cleaner/commit/d94169a)) _(by glennmichael123)_

## Contributors

- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.4.0...v1.4.1)

## ✨ Features

- **splash**: prefetch caches, index files, and animate splash screen ([851bee6](https://github.com/stacksjs/system-cleaner/commit/851bee6)) _(by glennmichael123)_

## 🐛 Bug Fixes

- **store**: call the App Store packaging command by its new name ([b4413b4](https://github.com/stacksjs/system-cleaner/commit/b4413b4)) _(by Chris)_

## Contributors

- _Chris_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.3.0...v1.4.0)

## ✨ Features

- **desktop**: improve contrast, single-instance lock, palette, FDA, and tray ([472968b](https://github.com/stacksjs/system-cleaner/commit/472968b)) _(by glennmichael123)_
- **settings**: polish Settings UI to match macOS System Settings ([f6334ac](https://github.com/stacksjs/system-cleaner/commit/f6334ac)) _(by glennmichael123)_
- **desktop**: add frameless and in-window splash screen ([5f9f120](https://github.com/stacksjs/system-cleaner/commit/5f9f120)) _(by glennmichael123)_
- **database**: recover a damaged database and say what was lost ([e86f404](https://github.com/stacksjs/system-cleaner/commit/e86f404)) _(by Chris)_
- **history**: record one click as one clean and limit retention ([30333c5](https://github.com/stacksjs/system-cleaner/commit/30333c5)) _(by Chris)_
- **updates**: run package upgrades as background jobs ([724f132](https://github.com/stacksjs/system-cleaner/commit/724f132)) _(by Chris)_
- **agent**: require a session and refuse foreign hosts ([0a91d43](https://github.com/stacksjs/system-cleaner/commit/0a91d43)) _(by Chris)_
- **cli**: add commands for duplicates, leftovers, startup and more ([86842fd](https://github.com/stacksjs/system-cleaner/commit/86842fd)) _(by Chris)_
- **tables**: style search-box, prevent toolbar/column clipping, and add global Shift-click range selection ([8781d5e](https://github.com/stacksjs/system-cleaner/commit/8781d5e)) _(by Chris)_
- **storage**: add live strips, skeleton rows, and tabular numbers on Large Files, Duplicates, and Similar Images ([b47ad30](https://github.com/stacksjs/system-cleaner/commit/b47ad30)) _(by Chris)_
- **vpn,clean,scans**: add VPN skeleton, adaptive polling, stream timeout, and safe readdir ([20b5672](https://github.com/stacksjs/system-cleaner/commit/20b5672)) _(by Chris)_
- **monitor,schedule,perf**: add skeletons, error retry, and hover-intent prefetch ([c279059](https://github.com/stacksjs/system-cleaner/commit/c279059)) _(by Chris)_
- **processes,activity**: add skeleton placeholders and fixed table columns ([f5a58c7](https://github.com/stacksjs/system-cleaner/commit/f5a58c7)) _(by Chris)_
- **permissions,security,apps**: add skeletons, permissions sort/CSV, and fixed column layout ([d7a5b57](https://github.com/stacksjs/system-cleaner/commit/d7a5b57)) _(by Chris)_
- **maintenance,schedule**: mount panels immediately with skeletons and fix pluralization ([b9f4379](https://github.com/stacksjs/system-cleaner/commit/b9f4379)) _(by Chris)_
- **ux**: eliminate layout shifts with skeleton tables, fixed columns, and live status strips ([b340ab2](https://github.com/stacksjs/system-cleaner/commit/b340ab2)) _(by Chris)_
- **scans**: stream Developer Junk and Leftover Data findings live as discovered ([77a0900](https://github.com/stacksjs/system-cleaner/commit/77a0900)) _(by Chris)_
- **similar,developer,orphans,tray**: fix orphan error deselection, add sorting, filters, CSV export, and tray shortcuts ([a89b0bf](https://github.com/stacksjs/system-cleaner/commit/a89b0bf)) _(by Chris)_
- **large-files,duplicates**: fix partial protect & duplicateCount bugs, add sorting, unreadable warning, and Home reset ([41b0147](https://github.com/stacksjs/system-cleaner/commit/41b0147)) _(by Chris)_
- **ux,settings**: add Settings Protected Paths manager, full search, reliable native notices, and keyboard polish ([5c87599](https://github.com/stacksjs/system-cleaner/commit/5c87599)) _(by Chris)_
- **disk**: add sidebar sort, inspector Open/Quick Look, Back navigation, and context Protect ([5bb33a3](https://github.com/stacksjs/system-cleaner/commit/5bb33a3)) _(by Chris)_
- **monitor,hub**: add live polling, interactive cards, hub cache invalidation, and Cmd+R refresh ([d82b143](https://github.com/stacksjs/system-cleaner/commit/d82b143)) _(by Chris)_
- **storage**: add sorting, filtering, keeper rules, sensitivity, and CSV fixes ([7119549](https://github.com/stacksjs/system-cleaner/commit/7119549)) _(by Chris)_

## 🐛 Bug Fixes

- **ci**: get the Home runtime from v1.3.0 when its download is gone ([249313b](https://github.com/stacksjs/system-cleaner/commit/249313b)) _(by Chris)_
- **deps**: declare the Craft runtime the desktop builds package ([92e2cdd](https://github.com/stacksjs/system-cleaner/commit/92e2cdd)) _(by Chris)_
- **agent**: build tool folders with POSIX separators on every host ([78792a4](https://github.com/stacksjs/system-cleaner/commit/78792a4)) _(by Chris)_
- **desktop**: fix Windows reveal test, close FDA loop, and add palette E2E ([1903e1b](https://github.com/stacksjs/system-cleaner/commit/1903e1b)) _(by glennmichael123)_
- **marketing**: correct claims and add link previews ([22b3e76](https://github.com/stacksjs/system-cleaner/commit/22b3e76)) _(by Chris)_
- **ui**: show a dash instead of figures that are not known ([a8069d4](https://github.com/stacksjs/system-cleaner/commit/a8069d4)) _(by Chris)_
- **tray**: keep background checks running while the popover is closed ([0815fc0](https://github.com/stacksjs/system-cleaner/commit/0815fc0)) _(by Chris)_
- **a11y**: trap focus in sheets and move real focus in lists ([38a342c](https://github.com/stacksjs/system-cleaner/commit/38a342c)) _(by Chris)_
- **dialogs**: name the action on confirmations and show errors in the app ([1c66563](https://github.com/stacksjs/system-cleaner/commit/1c66563)) _(by Chris)_
- **disk**: keep the picked item while the pointer moves ([795176e](https://github.com/stacksjs/system-cleaner/commit/795176e)) _(by Chris)_
- **settings**: reset every setting and show what failed ([e49ae57](https://github.com/stacksjs/system-cleaner/commit/e49ae57)) _(by Chris)_
- **schedule**: block saving until the schedule has loaded ([6faa59c](https://github.com/stacksjs/system-cleaner/commit/6faa59c)) _(by Chris)_
- **security**: act on threats and never overstate protection ([481fcc1](https://github.com/stacksjs/system-cleaner/commit/481fcc1)) _(by Chris)_
- **applications**: report failed checks and mark user data ([1bfe800](https://github.com/stacksjs/system-cleaner/commit/1bfe800)) _(by Chris)_
- **ui**: give the reason when a list cannot load ([6b8b5a9](https://github.com/stacksjs/system-cleaner/commit/6b8b5a9)) _(by Chris)_
- **cleanup**: show load errors and run a clean as one batch ([9712dc7](https://github.com/stacksjs/system-cleaner/commit/9712dc7)) _(by Chris)_
- **ui**: keep the last results when a scan fails ([9cb4d46](https://github.com/stacksjs/system-cleaner/commit/9cb4d46)) _(by Chris)_
- **updates**: claim up to date only after every check answers ([656f0a6](https://github.com/stacksjs/system-cleaner/commit/656f0a6)) _(by Chris)_
- **updates**: say when a check failed or a tool is missing ([b196a9b](https://github.com/stacksjs/system-cleaner/commit/b196a9b)) _(by Chris)_
- **vpn**: verify the core before running it as root ([e7dc08b](https://github.com/stacksjs/system-cleaner/commit/e7dc08b)) _(by Chris)_
- **protection**: keep what a malware scan found before time ran out ([ff4a4a0](https://github.com/stacksjs/system-cleaner/commit/ff4a4a0)) _(by Chris)_
- **duplicates**: always keep one copy of each file ([9184c4b](https://github.com/stacksjs/system-cleaner/commit/9184c4b)) _(by Chris)_
- **uninstall**: remove the app before its data, and ask first ([7432dcd](https://github.com/stacksjs/system-cleaner/commit/7432dcd)) _(by Chris)_
- **schedule**: keep unattended cleans to safe targets ([f1728a2](https://github.com/stacksjs/system-cleaner/commit/f1728a2)) _(by Chris)_
- **desktop**: stop other software loading code into the app ([bef0b80](https://github.com/stacksjs/system-cleaner/commit/bef0b80)) _(by Chris)_
- **agent**: find Homebrew and Pantry when opened from Finder ([9839427](https://github.com/stacksjs/system-cleaner/commit/9839427)) _(by Chris)_
- **api**: close the gap that let two scans start at once ([9f958d8](https://github.com/stacksjs/system-cleaner/commit/9f958d8)) _(by Chris)_
- **api**: report folders that were too slow to measure ([4e29f90](https://github.com/stacksjs/system-cleaner/commit/4e29f90)) _(by Chris)_
- **startup**: read Windows program paths that contain spaces ([666c0f4](https://github.com/stacksjs/system-cleaner/commit/666c0f4)) _(by Chris)_
- **startup**: show items launchd has switched off as disabled ([1e9e75b](https://github.com/stacksjs/system-cleaner/commit/1e9e75b)) _(by Chris)_
- **cli**: respect protected paths and ask before slow tasks ([e59d47c](https://github.com/stacksjs/system-cleaner/commit/e59d47c)) _(by Chris)_
- **cli**: print valid JSON and accurate results ([1862941](https://github.com/stacksjs/system-cleaner/commit/1862941)) _(by Chris)_
- **uninstall**: match leftovers by bundle id, not by name ([9d3456e](https://github.com/stacksjs/system-cleaner/commit/9d3456e)) _(by Chris)_
- **orphans**: leave out data that belongs to installed apps ([6d04deb](https://github.com/stacksjs/system-cleaner/commit/6d04deb)) _(by Chris)_
- **clean**: count nested folders once in totals ([f419dd3](https://github.com/stacksjs/system-cleaner/commit/f419dd3)) _(by Chris)_
- **clean**: keep results when one folder cannot be read ([dcb23ae](https://github.com/stacksjs/system-cleaner/commit/dcb23ae)) _(by Chris)_
- **clean**: report each deleted snapshot by its own result ([5e47bf0](https://github.com/stacksjs/system-cleaner/commit/5e47bf0)) _(by Chris)_
- **extensions**: remove an extension from one profile only ([53763ba](https://github.com/stacksjs/system-cleaner/commit/53763ba)) _(by Chris)_
- **privacy**: keep Firefox bookmarks when history is cleared ([f8340d7](https://github.com/stacksjs/system-cleaner/commit/f8340d7)) _(by Chris)_
- **clean**: count shared browser caches once and spare site data ([043c6a9](https://github.com/stacksjs/system-cleaner/commit/043c6a9)) _(by Chris)_
- **clean**: stop calling irreplaceable data safe to clean ([c569155](https://github.com/stacksjs/system-cleaner/commit/c569155)) _(by Chris)_
- **monitor**: use one memory reading on every screen ([0915b87](https://github.com/stacksjs/system-cleaner/commit/0915b87)) _(by Chris)_
- **processes**: count CPU across every process and keep full names ([062b05e](https://github.com/stacksjs/system-cleaner/commit/062b05e)) _(by Chris)_
- **monitor**: never raise the health score as load rises ([dc0da2a](https://github.com/stacksjs/system-cleaner/commit/dc0da2a)) _(by Chris)_
- **disk**: stop matching flat images as similar ([09e63bf](https://github.com/stacksjs/system-cleaner/commit/09e63bf)) _(by Chris)_
- **disk**: refuse to shred a file with other hard links ([e66a5c9](https://github.com/stacksjs/system-cleaner/commit/e66a5c9)) _(by Chris)_
- **disk**: count the space files occupy, not their length ([89e4ec6](https://github.com/stacksjs/system-cleaner/commit/89e4ec6)) _(by Chris)_
- **core**: tell an unmeasured folder from an empty one ([62f90a4](https://github.com/stacksjs/system-cleaner/commit/62f90a4)) _(by Chris)_
- **core**: refuse package names that look like options ([c48eeac](https://github.com/stacksjs/system-cleaner/commit/c48eeac)) _(by Chris)_
- **core**: skip system disk images and time out dead mounts ([e7eb1a1](https://github.com/stacksjs/system-cleaner/commit/e7eb1a1)) _(by Chris)_

## ⚡ Performance Improvements

- **updates,api**: show cached updates instantly, parallelize checks, and cache slow read endpoints ([fbf2acf](https://github.com/stacksjs/system-cleaner/commit/fbf2acf)) _(by Chris)_
- **monitor,updates,self-update**: dedupe stats polling, throttle idle polls, and cache cask info ([2f8769c](https://github.com/stacksjs/system-cleaner/commit/2f8769c)) _(by Chris)_
- **ux**: throttle background polling, sync toolbar sidebar toggle, and add Processes error/CSV ([91132b0](https://github.com/stacksjs/system-cleaner/commit/91132b0)) _(by Chris)_
- **clean**: batch lsof for incomplete downloads, skip symlinks in extensions, and make target scan async ([a09e299](https://github.com/stacksjs/system-cleaner/commit/a09e299)) _(by Chris)_

## ♻️ Code Refactoring

- **ui**: share size, path and request helpers between screens ([529fabe](https://github.com/stacksjs/system-cleaner/commit/529fabe)) _(by Chris)_
- **api**: drop endpoints no screen calls ([dcd0a0d](https://github.com/stacksjs/system-cleaner/commit/dcd0a0d)) _(by Chris)_
- **cli**: share prompts, reports and removal checks ([3671976](https://github.com/stacksjs/system-cleaner/commit/3671976)) _(by Chris)_
- **monitor**: remove unused Bluetooth, proxy and purgeable readers ([fa244dc](https://github.com/stacksjs/system-cleaner/commit/fa244dc)) _(by Chris)_

## 📝 Documentation

- match the guides to what the app does ([18c7b57](https://github.com/stacksjs/system-cleaner/commit/18c7b57)) _(by Chris)_

## ✅ Tests

- **monitor**: check the path of a process started by its path ([7fe180c](https://github.com/stacksjs/system-cleaner/commit/7fe180c)) _(by Chris)_
- **uninstall**: keep the Mac leftover tests off Windows ([b50ebad](https://github.com/stacksjs/system-cleaner/commit/b50ebad)) _(by Chris)_
- **vpn**: expect the exact user the command runs as ([6c5ee32](https://github.com/stacksjs/system-cleaner/commit/6c5ee32)) _(by Chris)_
- **updates**: run the Homebrew job tests only where a shell exists ([2851842](https://github.com/stacksjs/system-cleaner/commit/2851842)) _(by Chris)_
- **core**: skip test folders on Windows paths too ([2259f09](https://github.com/stacksjs/system-cleaner/commit/2259f09)) _(by Chris)_
- **clean**: look for Chrome where the current platform keeps it ([bc4c528](https://github.com/stacksjs/system-cleaner/commit/bc4c528)) _(by Chris)_
- **notifications**: cover tray relay ack fallback and sort DiskPanel classes ([1c3a195](https://github.com/stacksjs/system-cleaner/commit/1c3a195)) _(by Chris)_
- **updater**: pass allowUnsignedUpdates to AutoUpdater fixture ([740463c](https://github.com/stacksjs/system-cleaner/commit/740463c)) _(by Chris)_

## 🔧 Chores

- remove dep that's installed through stx ([e784ee7](https://github.com/stacksjs/system-cleaner/commit/e784ee7)) _(by Chris)_
- wip ([70dd9a8](https://github.com/stacksjs/system-cleaner/commit/70dd9a8)) _(by Chris)_
- **deps**: upgrade Craft runtime to 0.0.592 to fix Finder reveal crash ([ff21741](https://github.com/stacksjs/system-cleaner/commit/ff21741)) _(by Chris)_

## Contributors

- _Chris_
- _glennmichael123_

## v1.3.0

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.13...v1.3.0)

- Upgrade the pinned Home runtime to v0.3.6 on macOS, Linux, and Windows. This restores filesystem rename operations, live disk watching, and installation timestamps required by the current app.
- Avoid a multi-second disk-counter parsing stall that made concurrent process monitoring time out under the shipped runtime.
- Gate macOS release artifacts on the runtime compatibility suite and real packaged-app tests, including scans, file deletion, history, and SQLite persistence.
- Include the redesigned menu-bar popover and Anti-Virus & Firewall screens, improved scan progress, and faster directory scanning and cleanup from main since v1.2.13.
- Preserve protected memory folders through symlinked paths and improve Quick Clean error handling and responsiveness.

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.12...v1.2.13)

## 🚀 Enhancements

- **desktop,cli**: upgrade all three platforms (macOS arm64, Linux x64, and Windows x64) to slim Home `home-app` v0.2.0 over `zig-js` (`-Dslim=true -Doptimize=ReleaseSmall`) — shrinking the macOS runtime from 14 MB to 5.4 MB, the Windows desktop app from ~61 MB to ~8 MB (with PE GUI subsystem patching for zero console flash), the Windows CLI from ~54 MB to ~3.6 MB, and adding a slim Linux x64 desktop bundle (`SystemCleaner-1.2.13-linux-x64.tar.gz`) and Linux x64 CLI (`system-cleaner-linux-x64.zip`) _(by Chris)_
- **linux**: implement user-scope XDG clean targets (`buildLinuxTargets`), FreeDesktop.org Trash (`$XDG_DATA_HOME/Trash/{files,info}` + `.trashinfo` collision handling), direct `/proc/meminfo` memory accounting, GNU `ps` process monitoring, Linux browser privacy/extension detection, and Linux system root protections (`/proc`, `/sys`, `/dev`, `/boot`, `/lib`, `/lib64`) _(by Chris)_
- **clean,monitor,desktop**: add macOS `Dia`, `Vivaldi`, `Opera`, and `Zen` browser support; fix Firefox cache & extension scanning on Windows and Linux; eliminate macOS-only `sysctl`/`vm_stat` subprocess calls on Linux & Windows; add `AbortController` timeouts across background UI fetches (`platform-gate`, `tray`, `auto-update`, `schedule-notice`, `activity-visits`); and add `ETag`/`304 Not Modified`, HTML caching, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` in the desktop agent server _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.11...v1.2.12)

## 🐛 Bug Fixes

- **desktop,ui**: fix missing icons and stuck hub loading skeletons in the native macOS app (`WKWebView`), and upgrade to Home `home-app` v0.1.5 with native Zig O(N) `Buffer` codecs, quiescent GC, kernel-polled pipes + `SIGCHLD` wake self-pipe, `stream.cancel()`, and HTTP `HEAD`/idle timeout (drops agent memory 31x from ~4.8 GB to ~150 MB and idle CPU from ~13–21% to ~0.1%) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.10...v1.2.11)

## 🐛 Bug Fixes

- **clean,desktop**: upgrade to Home `home-app` v0.1.3 (fixes Quick Clean `fs.promises.lstat` deletion and macOS `os.freemem()` dashboard memory metrics) and surface real non-`ENOENT` errors in `cleanDirectory` ([c68e4991](https://github.com/stacksjs/system-cleaner/commit/c68e4991)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.9...v1.2.10)

## 🐛 Bug Fixes

- **desktop**: upgrade to Home `home-app` v0.1.2 to fix native `fetch()` redirects to GitHub Release assets during self-update checks ([51158ecb](https://github.com/stacksjs/system-cleaner/commit/51158ecb)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.8...v1.2.9)

## 🚀 Enhancements

- **desktop**: upgrade to Home `home-app` v0.1.1 with native Zig `Buffer.indexOf` (~430x faster launcher startup, instant menu-bar tray launch) ([724c0bf9](https://github.com/stacksjs/system-cleaner/commit/724c0bf9)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.7...v1.2.8)

## 🚀 Enhancements

- **desktop,cli**: power macOS app, Mac App Store build, and slim macOS CLI with Home `home-app` v0.1.0 runtime over `zig-js` v0.2.2 ([0ef0a7d5](https://github.com/stacksjs/system-cleaner/commit/0ef0a7d5)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.6...v1.2.7)

## 🐛 Bug Fixes

- **desktop,ux**: upgrade to zig-js-runtime v0.2.2 (fixes Disk Usage, Quick Clean, plist speed) and add readable errors with BugHQ notification button ([e5a938a](https://github.com/stacksjs/system-cleaner/commit/e5a938a)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.5...v1.2.6)

## 🐛 Bug Fixes

- **desktop**: upgrade to zig-js-runtime v0.2.1 (fixes launcher startup & in-runtime self-update streams) and add launcher smoke test ([64ebfa1](https://github.com/stacksjs/system-cleaner/commit/64ebfa1)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.4...v1.2.5)

## 🐛 Bug Fixes

- **ci**: stage macOS CLI zip as a separate flat artifact for release merge ([d177f18](https://github.com/stacksjs/system-cleaner/commit/d177f18)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.3...v1.2.4)

## 🐛 Bug Fixes

- **e2e**: wait for navigation links and toolbar breadcrumb before clicking ([0c85bbe](https://github.com/stacksjs/system-cleaner/commit/0c85bbe)) _(by Chris)_

## ⚡ Performance Improvements

- **desktop,store**: upgrade to zig-js-runtime v0.2.0 with stream Response fix and Mac App Store support ([c6b8dd6](https://github.com/stacksjs/system-cleaner/commit/c6b8dd6)) _(by Chris)_
- **cli**: compile macOS arm64 CLI with slim zig-js-runtime v0.2.0 (40.4 MB -> 2.2 MB) ([307de35](https://github.com/stacksjs/system-cleaner/commit/307de35)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.2...v1.2.3)

## ⚡ Performance Improvements

- **desktop**: package macOS desktop launcher with slim zig-js-runtime v0.1.0 ([9646797](https://github.com/stacksjs/system-cleaner/commit/9646797)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.1...v1.2.2)

## ⚡ Performance Improvements

- **desktop**: use craft-webview runtime and deduplicate generated desktop CSS ([9dfe7f3](https://github.com/stacksjs/system-cleaner/commit/9dfe7f3)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.2.0...v1.2.1)

## ✨ Features

- **ux**: sync Dock badge from background tray and enable double-click Quick Look on file rows ([9302dcb](https://github.com/stacksjs/system-cleaner/commit/9302dcb)) _(by Chris)_
- **export**: add native NSSavePanel CSV export on Large Files and Installed Apps ([b0f2ebc](https://github.com/stacksjs/system-cleaner/commit/b0f2ebc)) _(by Chris)_
- **context-menu**: add native right-click NSMenu on Updates, Secure Erase queue, and Privacy kept domains ([b5637ec](https://github.com/stacksjs/system-cleaner/commit/b5637ec)) _(by Chris)_
- **settings**: add live macOS Notification Center permission status and System Settings shortcut ([4e515fc](https://github.com/stacksjs/system-cleaner/commit/4e515fc)) _(by Chris)_
- **macos**: add Export as PDF menu item, native Relaunch, sidebar vibrancy sync, and System/Network Settings actions ([bc77287](https://github.com/stacksjs/system-cleaner/commit/bc77287)) _(by Chris)_
- **privacy**: add native Clear Clipboard (NSPasteboard) action on Privacy, Palette, and Tray ([70fe6bf](https://github.com/stacksjs/system-cleaner/commit/70fe6bf)) _(by Chris)_
- **gestures**: add native macOS trackpad swipe Back/Forward and Finder keyboard shortcuts ([76d7610](https://github.com/stacksjs/system-cleaner/commit/76d7610)) _(by Chris)_
- **palette**: add native Spotlight-style Command Palette (Cmd+K) and Shortcuts sheet (Cmd+/) ([88f4240](https://github.com/stacksjs/system-cleaner/commit/88f4240)) _(by Chris)_
- **export**: add native PDF export on Activity and Focus-aware low-disk alerts ([924002f](https://github.com/stacksjs/system-cleaner/commit/924002f)) _(by Chris)_
- **monitor**: add thermal/Low Power badge, Copy System Specs, and Disk Quick Look button ([90de3da](https://github.com/stacksjs/system-cleaner/commit/90de3da)) _(by Chris)_
- **shortcuts**: add Cmd+A select all, Cmd+Shift+Delete Empty Trash, and Center Window ([d7cdd47](https://github.com/stacksjs/system-cleaner/commit/d7cdd47)) _(by Chris)_
- **ux**: add native drag-over drop indicator overlay across screens ([7622b8f](https://github.com/stacksjs/system-cleaner/commit/7622b8f)) _(by Chris)_
- **monitor**: add macOS thermal and Low Power indicators plus monitor context menus ([aa2aa17](https://github.com/stacksjs/system-cleaner/commit/aa2aa17)) _(by Chris)_
- **notifications**: add native notifications for VPN state, ready updates, and low disk alerts ([8c64490](https://github.com/stacksjs/system-cleaner/commit/8c64490)) _(by Chris)_
- **windows**: add Float on Top, native Print, Cmd+W close, and Touch Bar controls ([620bcb1](https://github.com/stacksjs/system-cleaner/commit/620bcb1)) _(by Chris)_
- **shortcuts**: add global hotkey, Cmd+Delete removal, and Disk Quick Look ([6ac160e](https://github.com/stacksjs/system-cleaner/commit/6ac160e)) _(by Chris)_
- **menubar**: add live menu bar stat readout and clickable tray quick actions ([3ea01d8](https://github.com/stacksjs/system-cleaner/commit/3ea01d8)) _(by Chris)_
- **touch-id**: add optional Touch ID confirmation for irreversible deletions ([61434cc](https://github.com/stacksjs/system-cleaner/commit/61434cc)) _(by Chris)_
- **macos**: sync system accent color, Dock badge, window titles, menu bar, tray, and Spotlight ([564831e](https://github.com/stacksjs/system-cleaner/commit/564831e)) _(by Chris)_
- **native**: add macOS context menus, Quick Look, drag-and-drop, and keyboard shortcuts ([8620f6e](https://github.com/stacksjs/system-cleaner/commit/8620f6e)) _(by Chris)_
- **notifications**: replace all in-app toasts and clean removal banners with native macOS notifications ([84c5977](https://github.com/stacksjs/system-cleaner/commit/84c5977)) _(by Chris)_
- **notifications**: add unified native notification pipeline with sounds and click routing ([99cd8d6](https://github.com/stacksjs/system-cleaner/commit/99cd8d6)) _(by Chris)_
- **bughq**: bake the SystemCleaner ingest key into desktop builds ([4611604](https://github.com/stacksjs/system-cleaner/commit/4611604)) _(by Chris)_
- **cleanup**: clearer result card and visible bug-report feedback ([79b643b](https://github.com/stacksjs/system-cleaner/commit/79b643b)) _(by Chris)_
- **marketing**: answer the questions people ask before installing ([6761f27](https://github.com/stacksjs/system-cleaner/commit/6761f27)) _(by Chris)_
- **brand**: purple mark and a macOS app icon ([730da89](https://github.com/stacksjs/system-cleaner/commit/730da89)) _(by Chris)_
- **blog**: serve the blog as stx pages on the marketing site ([5a1f39b](https://github.com/stacksjs/system-cleaner/commit/5a1f39b)) _(by Chris)_
- **blog**: add 16:9 cover screenshot and fix canonical blog domain ([54569b2](https://github.com/stacksjs/system-cleaner/commit/54569b2)) _(by Chris)_
- **domain**: serve systemcleaner.app and redirect system-cleaner.app to it ([6c663e7](https://github.com/stacksjs/system-cleaner/commit/6c663e7)) _(by Chris)_
- **blog**: emit full-content RSS 2.0, JSON Feed 1.1, and feed auto-discovery ([34574f3](https://github.com/stacksjs/system-cleaner/commit/34574f3)) _(by Chris)_
- **blog**: add BunPress blog and SystemCleaner 1.0 launch post ([d85cb72](https://github.com/stacksjs/system-cleaner/commit/d85cb72)) _(by Chris)_

## 🐛 Bug Fixes

- **uninstall**: show no install date for zip-extracted bundles ([49cee1f](https://github.com/stacksjs/system-cleaner/commit/49cee1f)) _(by Chris)_
- **blog**: satisfy PostMeta type in build-blog fallback ([59121f6](https://github.com/stacksjs/system-cleaner/commit/59121f6)) _(by Chris)_

## ⚡ Performance Improvements

- **bundle**: prune unreferenced marketing CSS, JS, and duplicate assets from desktop web payload ([412e6a3](https://github.com/stacksjs/system-cleaner/commit/412e6a3)) _(by Chris)_
- **desktop**: replace heavy ORM runtime imports with direct bun:sqlite store ([4eed45e](https://github.com/stacksjs/system-cleaner/commit/4eed45e)) _(by Chris)_

## 📝 Documentation

- **privacy**: disclose opt-in bug reports and the VPN, require macOS 15 ([3237ad0](https://github.com/stacksjs/system-cleaner/commit/3237ad0)) _(by Chris)_
- **marketing**: retake the shots once every card has its numbers ([60ca607](https://github.com/stacksjs/system-cleaner/commit/60ca607)) _(by Chris)_
- **marketing**: reshoot the showcase and App Store screenshots ([d5c6397](https://github.com/stacksjs/system-cleaner/commit/d5c6397)) _(by Chris)_

## ✅ Tests

- **native**: add Wave 3 unit tests for Command Palette, trackpad swipes, clipboard clear, CSV export, and notifications ([03b3449](https://github.com/stacksjs/system-cleaner/commit/03b3449)) _(by Chris)_
- **native**: add Wave 2 unit tests for Touch ID, menu bar stats, low-disk alerts, thermal state, and shortcuts ([fc207d3](https://github.com/stacksjs/system-cleaner/commit/fc207d3)) _(by Chris)_
- **native**: add unit tests for native notifications, Quick Look, and context menus ([5165e3f](https://github.com/stacksjs/system-cleaner/commit/5165e3f)) _(by Chris)_

## 🔧 Chores

- wip ([629a127](https://github.com/stacksjs/system-cleaner/commit/629a127)) _(by Chris)_
- **deps**: bump @stacksjs/ts-cloud to 0.16.161 for registrar parking cleanup ([2043f43](https://github.com/stacksjs/system-cleaner/commit/2043f43)) _(by Chris)_
- **env**: re-key production env with the shared Porkbun and Hetzner credentials ([e8b6d85](https://github.com/stacksjs/system-cleaner/commit/e8b6d85)) _(by Chris)_
- **cloud**: exclude local desktop/app-store build artifacts from server release tarballs ([5ee6f77](https://github.com/stacksjs/system-cleaner/commit/5ee6f77)) _(by Chris)_
- satisfy pickier in the blog views and icon script ([b5f5f32](https://github.com/stacksjs/system-cleaner/commit/b5f5f32)) _(by Chris)_
- **blog**: keep canonical systemcleaner.app domain in blog config ([1a3ae3d](https://github.com/stacksjs/system-cleaner/commit/1a3ae3d)) _(by Chris)_
- **deps**: upgrade Stacks to 0.75.777 and stx to 0.2.1004 ([090469d](https://github.com/stacksjs/system-cleaner/commit/090469d)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.1.0...v1.2.0)

## ✨ Features

- **vpn**: upgrade to Localtunnels v0.3.11 and add kill switch, DNS, keygen, and diagnostics ([0ddf968](https://github.com/stacksjs/system-cleaner/commit/0ddf968)) _(by Chris)_
- **bughq**: add opt-in bug & diagnostic reporting with PII scrubbing ([24077c2](https://github.com/stacksjs/system-cleaner/commit/24077c2)) _(by Chris)_
- **ui**: upgrade deletion progress indicators, button loading states, and distinct Trash vs Delete colors ([aa2d985](https://github.com/stacksjs/system-cleaner/commit/aa2d985)) _(by Chris)_
- **notifications**: add reliable native macOS notification delivery with agent fallback and Settings test ([b98b689](https://github.com/stacksjs/system-cleaner/commit/b98b689)) _(by Chris)_

## 🐛 Bug Fixes

- **bughq**: lazy-load DB preference hooks to preserve test DB isolation ([2c8431d](https://github.com/stacksjs/system-cleaner/commit/2c8431d)) _(by Chris)_
- **ui**: preserve direct scanCleanupSizes(true) call in Quick Clean handlers ([14e0ab6](https://github.com/stacksjs/system-cleaner/commit/14e0ab6)) _(by Chris)_
- **ui**: dedupe nested Quick Clean selections and show Full Disk Access notice ([c6a3ac3](https://github.com/stacksjs/system-cleaner/commit/c6a3ac3)) _(by Chris)_
- **api,schedule**: filter unreadable TCC targets and dedupe nested sweeps ([b975542](https://github.com/stacksjs/system-cleaner/commit/b975542)) _(by Chris)_
- **clean,core**: handle file targets, Data Vault skips, EPERM resilience, and nested dedupe ([664abe1](https://github.com/stacksjs/system-cleaner/commit/664abe1)) _(by Chris)_
- **clean**: count empty directory blocks in post-clean fast path ([b73b691](https://github.com/stacksjs/system-cleaner/commit/b73b691)) _(by Chris)_

## ⚡ Performance Improvements

- **ui**: batch orphan cleaning state updates and debounce disk suggestion search ([0f5c1d1](https://github.com/stacksjs/system-cleaner/commit/0f5c1d1)) _(by Chris)_
- **disk,uninstall**: reuse duplicate hash buffers and parallelize async remnant discovery ([baf5270](https://github.com/stacksjs/system-cleaner/commit/baf5270)) _(by Chris)_
- **clean**: replace unbounded sync privacy sizing with async deadline-bounded walker ([cc44eb9](https://github.com/stacksjs/system-cleaner/commit/cc44eb9)) _(by Chris)_
- **core**: use async plist lookup and cap concurrent sips icon renders ([d9de88f](https://github.com/stacksjs/system-cleaner/commit/d9de88f)) _(by Chris)_
- **clean,uninstall,api**: use async non-blocking deletion and skip redundant post-clean du ([9e37a39](https://github.com/stacksjs/system-cleaner/commit/9e37a39)) _(by Chris)_
- **cleanup,disk**: parallelize bulk pre-sizing and use async non-blocking deletion ([9e17f0e](https://github.com/stacksjs/system-cleaner/commit/9e17f0e)) _(by Chris)_
- **ui**: pause hidden timers, tear down off-screen process sockets, and avoid JSON codegen ([18477b0](https://github.com/stacksjs/system-cleaner/commit/18477b0)) _(by Chris)_
- **workers,monitor**: drop duplicate scan snapshots, mtime-guard progress reads, and fix macOS memory reporting ([d16d604](https://github.com/stacksjs/system-cleaner/commit/d16d604)) _(by Chris)_
- **api,disk**: parallelize user-profile with timeouts and speed up project artifact scans ([e6d0e8f](https://github.com/stacksjs/system-cleaner/commit/e6d0e8f)) _(by Chris)_
- **core,clean,uninstall**: eliminate sync plist, cask, and disk-info stalls on agent thread ([64b7386](https://github.com/stacksjs/system-cleaner/commit/64b7386)) _(by Chris)_

## 💄 Styles

- **ui**: sort button utility classes for pickier lint ([fe8adc6](https://github.com/stacksjs/system-cleaner/commit/fe8adc6)) _(by Chris)_

## ✅ Tests

- **bughq,vpn**: cover opt-in BugHQ reporting, PII scrubbing, and VPN kill switch/DNS ([9c7aa23](https://github.com/stacksjs/system-cleaner/commit/9c7aa23)) _(by Chris)_
- **clean**: cover Quick Clean file targets, nested dedupe, Data Vaults, and EPERM ([fb85b28](https://github.com/stacksjs/system-cleaner/commit/fb85b28)) _(by Chris)_
- **perf**: cover async plist, icon lookup, preserve removal, and privacy scan ([29ad01f](https://github.com/stacksjs/system-cleaner/commit/29ad01f)) _(by Chris)_
- **ui**: cover removal progress, completion notifications, and distinct Trash vs Delete buttons ([8636c7e](https://github.com/stacksjs/system-cleaner/commit/8636c7e)) _(by Chris)_

## 💚 Continuous Integration

- **store**: handle queued App Store version state during Pantry listing sync ([ea4c897](https://github.com/stacksjs/system-cleaner/commit/ea4c897)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.0.2...v1.1.0)

## ✨ Features

- polish sidebar shortcuts, Settings, and cleanup feedback ([c200bb4](https://github.com/stacksjs/system-cleaner/commit/c200bb4)) _(by Chris)_

## 🐛 Bug Fixes

- **ui**: bound background metric concurrency and abort detached page scans on navigate ([d6cd71e](https://github.com/stacksjs/system-cleaner/commit/d6cd71e)) _(by Chris)_
- **vpn,build**: harden VPN lock recovery and compare Windows Craft semver ([9dae973](https://github.com/stacksjs/system-cleaner/commit/9dae973)) _(by Chris)_
- **ui**: fix leaks, keyboard accessibility, rescan shortcuts, and selection desyncs ([4b0b87e](https://github.com/stacksjs/system-cleaner/commit/4b0b87e)) _(by Chris)_
- **ui**: harden Updates error handling, badge sync, icons, and Settings/Sandbox UI ([57d1c95](https://github.com/stacksjs/system-cleaner/commit/57d1c95)) _(by Chris)_
- **ui**: protect duplicate keepers, drop build-time host facts in monitor, and guard schedule 400 ([7a90ef1](https://github.com/stacksjs/system-cleaner/commit/7a90ef1)) _(by Chris)_
- **api**: enforce protected paths, fix cache invalidation, Windows paths, and sandbox checks ([4205186](https://github.com/stacksjs/system-cleaner/commit/4205186)) _(by Chris)_
- **desktop**: harden agent server, launcher port timeout, SQLite WAL, and scan streaming ([e71f6cd](https://github.com/stacksjs/system-cleaner/commit/e71f6cd)) _(by Chris)_
- **monitor**: fix macOS disk I/O, memory pressure, process names, and polling overhead ([13d9cf5](https://github.com/stacksjs/system-cleaner/commit/13d9cf5)) _(by Chris)_
- **clean,disk**: fix Safari/Firefox privacy cleaning, similar-image batching, and duplicate hard-links ([e59da4c](https://github.com/stacksjs/system-cleaner/commit/e59da4c)) _(by Chris)_
- **core**: harden plist parsing, sandbox grant checks, cache bounds, and orphan sizing ([2c40524](https://github.com/stacksjs/system-cleaner/commit/2c40524)) _(by Chris)_
- **security**: eliminate shell injection and unsafe defaults in startup and CLI ([25ea349](https://github.com/stacksjs/system-cleaner/commit/25ea349)) _(by Chris)_
- **security**: harden path safety, trash validation, and exec timeout cleanup ([fe308ca](https://github.com/stacksjs/system-cleaner/commit/fe308ca)) _(by Chris)_
- bound browser checks during extension removal ([e49aab7](https://github.com/stacksjs/system-cleaner/commit/e49aab7)) _(by Chris)_
- **store**: measure granted folders inside the app ([759cc91](https://github.com/stacksjs/system-cleaner/commit/759cc91)) _(by Chris)_
- **store**: measure disk space inside the sandbox ([57e3998](https://github.com/stacksjs/system-cleaner/commit/57e3998)) _(by Chris)_
- **store**: bundle Craft with folder access support ([aa4050d](https://github.com/stacksjs/system-cleaner/commit/aa4050d)) _(by Chris)_
- deliver macOS cleanup notifications in the foreground ([a03d8e1](https://github.com/stacksjs/system-cleaner/commit/a03d8e1)) _(by Chris)_
- **store**: skip the direct installer during Store builds ([b2d91ad](https://github.com/stacksjs/system-cleaner/commit/b2d91ad)) _(by Chris)_
- **store**: restore sandbox detection and installer permissions ([9cb78cb](https://github.com/stacksjs/system-cleaner/commit/9cb78cb)) _(by Chris)_

## ⚡ Performance Improvements

- **core,clean**: async plist reads, self-closing dict fix, and concurrent orphan scans ([48e7e10](https://github.com/stacksjs/system-cleaner/commit/48e7e10)) _(by Chris)_

## ✅ Tests

- **update**: compare relative relaunch loop durations to prevent load flakes ([b19f2f8](https://github.com/stacksjs/system-cleaner/commit/b19f2f8)) _(by Chris)_
- align cleanup scan guard, history invalidation, and relaunch timing assertions ([8b1122e](https://github.com/stacksjs/system-cleaner/commit/8b1122e)) _(by Chris)_

## 💚 Continuous Integration

- **store**: publish Mac App Store releases and sync listing via Pantry ([dbac1cc](https://github.com/stacksjs/system-cleaner/commit/dbac1cc)) _(by Chris)_

## 🔧 Chores

- **config**: remove duplicate config/stx.ts, sync stx router config, and align macOS 15 requirement ([eab6137](https://github.com/stacksjs/system-cleaner/commit/eab6137)) _(by Chris)_

## 🎉 Miscellaneous

- Merge remote-tracking branch 'origin/main' into codex/mac-app-store-validation ([0860fc0](https://github.com/stacksjs/system-cleaner/commit/0860fc0)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.0.1...v1.0.2)

## ✨ Features

- add activity history and improve disk usage cleanup ([10f1813](https://github.com/stacksjs/system-cleaner/commit/10f1813)) _(by Chris)_
- **vpn**: rebuild the Localtunnels connection flow ([cb07c40](https://github.com/stacksjs/system-cleaner/commit/cb07c40)) _(by Chris)_

## 🐛 Bug Fixes

- **cleanup**: show consistent removal progress and results ([a97226b](https://github.com/stacksjs/system-cleaner/commit/a97226b)) _(by Chris)_
- **updates**: unify the in-app software update flow ([4c09adc](https://github.com/stacksjs/system-cleaner/commit/4c09adc)) _(by Chris)_
- **vpn**: upgrade to Localtunnels 0.3.2 ([7760ac8](https://github.com/stacksjs/system-cleaner/commit/7760ac8)) _(by Chris)_
- **vpn**: handle macOS tunnel startup and shutdown ([93f0155](https://github.com/stacksjs/system-cleaner/commit/93f0155)) _(by Chris)_
- **clean**: keep Claude Code memory when cleaning session history ([abf4ef2](https://github.com/stacksjs/system-cleaner/commit/abf4ef2)) _(by glennmichael123)_
- **store**: record SystemCleaner build 4 review details ([ff1175e](https://github.com/stacksjs/system-cleaner/commit/ff1175e)) _(by Chris Breuer)_
- **store**: document SystemCleaner binary and sandbox changes ([08109f4](https://github.com/stacksjs/system-cleaner/commit/08109f4)) _(by Chris Breuer)_
- use the native macOS Trash command for bulk cleanup ([84c5485](https://github.com/stacksjs/system-cleaner/commit/84c5485)) _(by Chris Breuer)_
- streamline applications, uninstall, and update restart ([674013a](https://github.com/stacksjs/system-cleaner/commit/674013a)) _(by Chris Breuer)_
- **router**: a glanced link no longer freezes the window it is clicked on ([750ee4f](https://github.com/stacksjs/system-cleaner/commit/750ee4f)) _(by glennmichael123)_
- **e2e**: fail with the page it died on, not twenty silent minutes ([bf529f4](https://github.com/stacksjs/system-cleaner/commit/bf529f4)) _(by glennmichael123)_
- **sandbox**: match the container suffix the way it is spelled ([0d05f04](https://github.com/stacksjs/system-cleaner/commit/0d05f04)) _(by glennmichael123)_
- **test**: let the update download tests travel to Windows ([94a8227](https://github.com/stacksjs/system-cleaner/commit/94a8227)) _(by glennmichael123)_

## ♻️ Code Refactoring

- **desktop**: build SystemCleaner with Buddy ([00367c0](https://github.com/stacksjs/system-cleaner/commit/00367c0)) _(by Chris Breuer)_

## ✅ Tests

- **clean**: compare preserved paths with the platform separator ([5ab2bff](https://github.com/stacksjs/system-cleaner/commit/5ab2bff)) _(by glennmichael123)_

## 💚 Continuous Integration

- name the Pantry publish token PANTRY_TOKEN ([419bd21](https://github.com/stacksjs/system-cleaner/commit/419bd21)) _(by Chris)_

## 🔧 Chores

- **css**: rename config/crosswind.ts to config/css.ts ([b6cae4b](https://github.com/stacksjs/system-cleaner/commit/b6cae4b)) _(by glennmichael123)_
- **deps**: pin the router packages so no unfixed copy is left on disk ([6932a6c](https://github.com/stacksjs/system-cleaner/commit/6932a6c)) _(by glennmichael123)_
- **deps**: take the released router fix and drop the local patch ([3ff49b1](https://github.com/stacksjs/system-cleaner/commit/3ff49b1)) _(by glennmichael123)_

## 🎉 Miscellaneous

- Merge pull request #36 from stacksjs/fix/keep-claude-memory ([68c2e1c](https://github.com/stacksjs/system-cleaner/commit/68c2e1c)) _(by Glenn Michael Torregosa)_ ([#36](https://github.com/stacksjs/system-cleaner/issues/36))

## Contributors

- _Chris_
- _Chris Breuer_
- _Glenn Michael Torregosa_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v1.0.0...v1.0.1)

## ✨ Features

- make the App Store edition read the home folder it is given ([8820f19](https://github.com/stacksjs/system-cleaner/commit/8820f19)) _(by Chris)_
- describe the Mac App Store listing in app-store.config.ts ([2e57575](https://github.com/stacksjs/system-cleaner/commit/2e57575)) _(by Chris)_

## 🐛 Bug Fixes

- **update**: collect abandoned downloads, and quit before relaunching ([54ab67f](https://github.com/stacksjs/system-cleaner/commit/54ab67f)) _(by glennmichael123)_
- give the home folder banner the Overview's own look ([316721d](https://github.com/stacksjs/system-cleaner/commit/316721d)) _(by Chris)_
- hide Quick Clean's Empty Trash button in the App Store edition ([fe09a34](https://github.com/stacksjs/system-cleaner/commit/fe09a34)) _(by Chris)_
- keep section pages still while their panels fill ([520f748](https://github.com/stacksjs/system-cleaner/commit/520f748)) _(by Chris)_
- get CI green again ([be0666b](https://github.com/stacksjs/system-cleaner/commit/be0666b)) _(by Chris)_
- make the App Store edition's provisioning profile readable ([3b71d26](https://github.com/stacksjs/system-cleaner/commit/3b71d26)) _(by Chris)_

## 📝 Documentation

- publish the privacy policy in the repository ([54fffd7](https://github.com/stacksjs/system-cleaner/commit/54fffd7)) _(by Chris)_

## 💚 Continuous Integration

- build the Mac App Store edition with this repo's own script ([d525911](https://github.com/stacksjs/system-cleaner/commit/d525911)) _(by Chris)_

## 🔧 Chores

- **deps**: stacks 0.75.628 ([895870f](https://github.com/stacksjs/system-cleaner/commit/895870f)) _(by Chris Breuer)_
- keep the Mac App Store listing out of China mainland ([9869d5d](https://github.com/stacksjs/system-cleaner/commit/9869d5d)) _(by Chris)_
- send App Review the edition's own review notes ([3a352a5](https://github.com/stacksjs/system-cleaner/commit/3a352a5)) _(by Chris)_

## Contributors

- _Chris_
- _Chris Breuer_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.25...v1.0.0)

## ✨ Features

- build a sandboxed Mac App Store edition ([238ecf7](https://github.com/stacksjs/system-cleaner/commit/238ecf7)) _(by Chris)_
- make the four inert Settings switches do what they say ([9697977](https://github.com/stacksjs/system-cleaner/commit/9697977)) _(by Chris)_
- make the automatic update check real and say so on the privacy page ([bc64d38](https://github.com/stacksjs/system-cleaner/commit/bc64d38)) _(by Chris)_
- fit section pages to the window and bring the website in line with the app ([5e354a6](https://github.com/stacksjs/system-cleaner/commit/5e354a6)) _(by Chris)_
- give every sidebar section its own coloured page ([01c566f](https://github.com/stacksjs/system-cleaner/commit/01c566f)) _(by Chris)_
- group the sidebar into labelled sections ([849dc03](https://github.com/stacksjs/system-cleaner/commit/849dc03)) _(by Chris)_

## 🐛 Bug Fixes

- run the daily update check from the menu bar popover too ([009db64](https://github.com/stacksjs/system-cleaner/commit/009db64)) _(by Chris)_
- keep automatic update checks off the network ([fb77a70](https://github.com/stacksjs/system-cleaner/commit/fb77a70)) _(by Chris)_
- keep the privacy page's source link on brand and plain-spoken use cases ([9529995](https://github.com/stacksjs/system-cleaner/commit/9529995)) _(by Chris)_
- tighten the app after an end-to-end pass ([32179c0](https://github.com/stacksjs/system-cleaner/commit/32179c0)) _(by Chris)_
- polish section pages, copy and marketing screenshots ([9a707f1](https://github.com/stacksjs/system-cleaner/commit/9a707f1)) _(by Chris)_

## ⚡ Performance Improvements

- keep the agent responsive, warm screens early, add motion ([467adcd](https://github.com/stacksjs/system-cleaner/commit/467adcd)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.24...v0.3.25)

## 🐛 Bug Fixes

- include preloaded tray artwork in desktop bundles ([0946e47](https://github.com/stacksjs/system-cleaner/commit/0946e47)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.23...v0.3.24)

## ✨ Features

- add a live native system tray overview ([9d42128](https://github.com/stacksjs/system-cleaner/commit/9d42128)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.22...v0.3.23)

## 🐛 Bug Fixes

- refine scan status and animate disk chart updates ([816939c](https://github.com/stacksjs/system-cleaner/commit/816939c)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.21...v0.3.22)

## 🐛 Bug Fixes

- make the app toolbar compact and consistent ([6721186](https://github.com/stacksjs/system-cleaner/commit/6721186)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.20...v0.3.21)

## 🐛 Bug Fixes

- stop owned app processes during update restarts ([3d0221d](https://github.com/stacksjs/system-cleaner/commit/3d0221d)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.19...v0.3.20)

## ✨ Features

- preserve cancellable scans and repair update controls ([db086b8](https://github.com/stacksjs/system-cleaner/commit/db086b8)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.18...v0.3.19)

## 🐛 Bug Fixes

- show scan results progressively and repair Finder actions ([22b94c7](https://github.com/stacksjs/system-cleaner/commit/22b94c7)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.17...v0.3.18)

## 🐛 Bug Fixes

- use Pantry provider resolution for installer tooling ([83df273](https://github.com/stacksjs/system-cleaner/commit/83df273)) _(by Chris)_
- **ci**: cancel superseded branch runs ([e62e01c](https://github.com/stacksjs/system-cleaner/commit/e62e01c)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.16...v0.3.17)

## 🐛 Bug Fixes

- resolve the native installer executable before running it ([bfc7d9f](https://github.com/stacksjs/system-cleaner/commit/bfc7d9f)) _(by Chris)_
- scope installer tooling to macOS builds ([1b1a8ce](https://github.com/stacksjs/system-cleaner/commit/1b1a8ce)) _(by Chris)_

## ✅ Tests

- audit visible Settings navigation at native window sizes ([5b6b6e4](https://github.com/stacksjs/system-cleaner/commit/5b6b6e4)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.15...v0.3.16)

## 🐛 Bug Fixes

- declare the SQLite dependency required by release builds ([20af6e6](https://github.com/stacksjs/system-cleaner/commit/20af6e6)) _(by Chris <chrisbreuer93@gmail.com>)_
- publish optimized native installers and synchronize app appearance ([40ec0fa](https://github.com/stacksjs/system-cleaner/commit/40ec0fa)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: retry the macOS build on another runner, and bound how long it can hang ([f0caf20](https://github.com/stacksjs/system-cleaner/commit/f0caf20)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.14...v0.3.15)

## ✨ Features

- **dmg**: put artwork behind the installer window ([b041783](https://github.com/stacksjs/system-cleaner/commit/b041783)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **dmg**: arrange the installer window instead of letting Finder guess ([bd4b987](https://github.com/stacksjs/system-cleaner/commit/bd4b987)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.13...v0.3.14)

## ✨ Features

- **similar**: find photos that look the same without being the same file ([e41d48b](https://github.com/stacksjs/system-cleaner/commit/e41d48b)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#34](https://github.com/stacksjs/system-cleaner/issues/34))

## 🐛 Bug Fixes

- **ci**: verify a release once it has assets, not when it is created ([9e0b29f](https://github.com/stacksjs/system-cleaner/commit/9e0b29f)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.11...v0.3.13)

## ✨ Features

- **permissions**: show what every app has been granted ([bfc65e3](https://github.com/stacksjs/system-cleaner/commit/bfc65e3)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#35](https://github.com/stacksjs/system-cleaner/issues/35), [#26](https://github.com/stacksjs/system-cleaner/issues/26))
- **maintenance**: list and delete local APFS snapshots ([6917e4a](https://github.com/stacksjs/system-cleaner/commit/6917e4a)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#33](https://github.com/stacksjs/system-cleaner/issues/33), [#26](https://github.com/stacksjs/system-cleaner/issues/26))

## 🐛 Bug Fixes

- **maintenance**: rebuild every volume's Spotlight index, not just the sealed one ([0781423](https://github.com/stacksjs/system-cleaner/commit/0781423)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#26](https://github.com/stacksjs/system-cleaner/issues/26))

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.11...v0.3.12)

## ✨ Features

- **permissions**: show what every app has been granted ([bfc65e3](https://github.com/stacksjs/system-cleaner/commit/bfc65e3)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#35](https://github.com/stacksjs/system-cleaner/issues/35), [#26](https://github.com/stacksjs/system-cleaner/issues/26))
- **maintenance**: list and delete local APFS snapshots ([6917e4a](https://github.com/stacksjs/system-cleaner/commit/6917e4a)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#33](https://github.com/stacksjs/system-cleaner/issues/33), [#26](https://github.com/stacksjs/system-cleaner/issues/26))

## 🐛 Bug Fixes

- **maintenance**: rebuild every volume's Spotlight index, not just the sealed one ([0781423](https://github.com/stacksjs/system-cleaner/commit/0781423)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#26](https://github.com/stacksjs/system-cleaner/issues/26))

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.10...v0.3.11)

## 🐛 Bug Fixes

- **tray**: restore the Dock icon from the page, and stay on a craft pantry has ([a5e56cc](https://github.com/stacksjs/system-cleaner/commit/a5e56cc)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **test**: the /Applications invariant is macOS-only ([9239cd0](https://github.com/stacksjs/system-cleaner/commit/9239cd0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **desktop**: bump craft 0.0.90 -> 0.0.395, restoring the Dock icon ([f12db5c](https://github.com/stacksjs/system-cleaner/commit/f12db5c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **orphans**: read the application folders, not just Spotlight's index ([a8f6866](https://github.com/stacksjs/system-cleaner/commit/a8f6866)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.9...v0.3.10)

## 🐛 Bug Fixes

- **tray**: ask for the menu bar on macOS only ([b8ad447](https://github.com/stacksjs/system-cleaner/commit/b8ad447)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **ci**: widen signalCode, and stop asserting POSIX paths on Windows ([dd9bf23](https://github.com/stacksjs/system-cleaner/commit/dd9bf23)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cleanup**: re-read free space after a clean ([d4a96fa](https://github.com/stacksjs/system-cleaner/commit/d4a96fa)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.8...v0.3.9)

## ✨ Features

- **tray**: show what is safe to clean in the menu bar, and clean it from there ([ad36c37](https://github.com/stacksjs/system-cleaner/commit/ad36c37)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **startup**: flag startup items whose program is gone ([8c68fd8](https://github.com/stacksjs/system-cleaner/commit/8c68fd8)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **orphans**: add the Leftover Data screen, and gate node_modules on a lockfile ([e6dd1ee](https://github.com/stacksjs/system-cleaner/commit/e6dd1ee)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **clean**: reclaim stale dependency trees ([2c2313d](https://github.com/stacksjs/system-cleaner/commit/2c2313d)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#28](https://github.com/stacksjs/system-cleaner/issues/28))
- **clean**: scan project-local build caches ([5074829](https://github.com/stacksjs/system-cleaner/commit/5074829)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#27](https://github.com/stacksjs/system-cleaner/issues/27))
- **orphans**: scan Application Support and Containers (#29) ([e2f9bc8](https://github.com/stacksjs/system-cleaner/commit/e2f9bc8)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#26](https://github.com/stacksjs/system-cleaner/issues/26), [#29](https://github.com/stacksjs/system-cleaner/issues/29))

## 🐛 Bug Fixes

- **tray**: open the window through Craft's native show action ([dda9fc2](https://github.com/stacksjs/system-cleaner/commit/dda9fc2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **ci**: the craft watcher now watches for the fix leaving ([10bd71c](https://github.com/stacksjs/system-cleaner/commit/10bd71c)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#24](https://github.com/stacksjs/system-cleaner/issues/24), [#25](https://github.com/stacksjs/system-cleaner/issues/25))
- **ci**: run the Windows desktop job under bash ([0da59be](https://github.com/stacksjs/system-cleaner/commit/0da59be)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 💚 Continuous Integration

- run the published bundle, not just a built one ([a0a5468](https://github.com/stacksjs/system-cleaner/commit/a0a5468)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🔧 Chores

- **deps**: update all non-major dependencies (updated) (#21) ([dbb0824](https://github.com/stacksjs/system-cleaner/commit/dbb0824)) _(by [github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot]))_ ([#21](https://github.com/stacksjs/system-cleaner/issues/21))
- **deps**: update dependency @vscode/vsce to 4.0.0 (#22) ([fc86bcc](https://github.com/stacksjs/system-cleaner/commit/fc86bcc)) _(by [github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot]))_ ([#22](https://github.com/stacksjs/system-cleaner/issues/22))
- **deps**: upgrade stacks 0.75.82 -> 0.75.262 ([8d7368d](https://github.com/stacksjs/system-cleaner/commit/8d7368d)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- ignore the generated migrations ([6d1e1b9](https://github.com/stacksjs/system-cleaner/commit/6d1e1b9)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## ⏪ Reverts

- remove duplicate project-cache and stale-dependency scanners ([60e28db](https://github.com/stacksjs/system-cleaner/commit/60e28db)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#27](https://github.com/stacksjs/system-cleaner/issues/27), [#28](https://github.com/stacksjs/system-cleaner/issues/28))

## Contributors

- _Glenn Michael Torregosa <gtorregosa@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.7...v0.3.8)

The Windows desktop app opens its window, and ships.

v0.3.7 shipped the Windows CLI and said the desktop app was macOS-only. It was:
`app/Desktop/launcher.ts` spawns the Craft runtime with `CREATE_NO_WINDOW`, so
that no console sits beside the app, and Craft's Windows runtime never called
`CoInitializeEx` — which left the thread with no COM apartment and
`CreateCoreWebView2EnvironmentWithOptions` failing with `CO_E_NOTINITIALIZED`
before any window existed. Nothing on this side could fix it; a COM apartment
belongs to a thread in the runtime's own process.

It is fixed upstream in craft-native/craft e2fc920f and shipped in Craft
v0.0.175, so `MIN_WINDOWS_CRAFT` floors the Windows runtime there. `deps.yaml`
still declares ^0.0.90 for macOS, which neither that problem nor the missing
`WebView2Loader.dll` in older archives ever touched.

`SystemCleaner-windows-x64.zip` is new: the desktop bundle, which existed only
as a CI artifact before. It is **unsigned** — there is no Windows signing
identity configured, SmartScreen will warn, and the published checksum is the
integrity signal. Both CLI binaries remain unsigned for the same reason. The
macOS `.dmg` is signed and notarized as before.

### What proves it

CI builds the bundle on Windows, launches it, and photographs the screen. That
step no longer tolerates `0x800401f0` by name, so it passes only when a window
actually appears:

    [windows] v0.0.90 is declared, but it cannot open a window on Windows; using v0.0.175
    window 'SystemCleaner' from craft-runtime after 3s
    [WebView2] Initialization complete

A second guard spawns the runtime five ways — piped and inherited stdio, with
and without `CREATE_NO_WINDOW`, and from a GUI-subsystem parent, which is what
the launcher actually does — and requires a webview from each. Three of those
five could not work before Craft v0.0.175.

`scripts/craft-com-watch.ts` is what noticed the fix: it reads each new Craft
release's PE import table and opens an issue the day `CoInitializeEx` appears,
rather than anyone remembering to check.

## ✨ Features

- **desktop**: the Windows window opens ([4e68bfd](https://github.com/stacksjs/system-cleaner/commit/4e68bfd)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#24](https://github.com/stacksjs/system-cleaner/issues/24))

## 💚 Continuous Integration

- publish the Windows desktop bundle ([9885e45](https://github.com/stacksjs/system-cleaner/commit/9885e45)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- watch for Craft initialising COM instead of remembering to look ([11d50a7](https://github.com/stacksjs/system-cleaner/commit/11d50a7)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- hold the Windows window failure to what was measured ([cb8846c](https://github.com/stacksjs/system-cleaner/commit/cb8846c)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.6...v0.3.7)

Windows support is complete: all nine features the app offers now work there,
up from four in v0.3.6. Quick Clean, disk scanning, Developer Junk, Privacy,
Processes, Startup Items, Applications, Maintenance and the Recycle Bin.

Two of those come with limits worth stating. **Applications** starts the
uninstaller a program registered for itself and says so — it does not remove
the program, wait for it, or report space freed, because most uninstallers
open a window and ask questions. **Maintenance** runs the four tasks that work
as the signed-in user and lists the other seven with the command to paste into
an elevated prompt, since the app cannot obtain administrator rights.

`system-cleaner-windows-x64.zip` holds the CLI. The desktop app is still
macOS-only: the Windows bundle builds and its agent serves correctly, but the
window cannot open until craft-native/craft#335 is fixed — Craft's Windows
runtime never initialises COM, so WebView2 fails before a window exists.

Both CLI binaries are unsigned. SmartScreen will warn on the Windows one.

### Also fixed on macOS

- Disk figures came from `df`'s columns, which on APFS describe different
  scopes — an 86%-full disk reported as 3% full, with mount points parsed as
  `455008 699738280 0% /`.
- CPU was summed from `ps` lifetime averages: 50% against a true 27.5%.
- The VPN status probe blocked the whole app for as long as it ran — 1.25s on
  a machine with the CLI installed, during which nothing else could be served.

## ✨ Features

- **maintenance**: Windows upkeep, split by what can actually run ([5b05f13](https://github.com/stacksjs/system-cleaner/commit/5b05f13)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **uninstall**: installed programs on Windows, and an honest uninstall ([b1ba4cd](https://github.com/stacksjs/system-cleaner/commit/b1ba4cd)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **startup**: what Windows starts at logon ([b5fc0c6](https://github.com/stacksjs/system-cleaner/commit/b5fc0c6)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **monitor**: the process list on Windows ([e664cda](https://github.com/stacksjs/system-cleaner/commit/e664cda)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **privacy**: browser and system privacy data on Windows ([45a3a0b](https://github.com/stacksjs/system-cleaner/commit/45a3a0b)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **desktop**: a Windows desktop bundle ([9abdfa5](https://github.com/stacksjs/system-cleaner/commit/9abdfa5)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))

## 🐛 Bug Fixes

- two consequences of turning the last capability on ([138a4fc](https://github.com/stacksjs/system-cleaner/commit/138a4fc)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **privacy**: test the platform logic, not what happens to be on the machine ([5956d0c](https://github.com/stacksjs/system-cleaner/commit/5956d0c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **monitor**: measure CPU from the kernel's counters, not by summing ps ([992f91a](https://github.com/stacksjs/system-cleaner/commit/992f91a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: stop the status probe freezing the whole app ([fdaf914](https://github.com/stacksjs/system-cleaner/commit/fdaf914)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **desktop**: read the Craft version from deps.yaml, not from an installed pantry ([4fe9265](https://github.com/stacksjs/system-cleaner/commit/4fe9265)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **desktop**: the Windows bundle build cannot spawn a shell script ([ba006e6](https://github.com/stacksjs/system-cleaner/commit/ba006e6)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **release**: checksum every attached asset, not whichever job uploaded last ([dcd694e](https://github.com/stacksjs/system-cleaner/commit/dcd694e)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## ♻️ Code Refactoring

- **desktop**: make the launcher's platform decisions checkable ([6356aab](https://github.com/stacksjs/system-cleaner/commit/6356aab)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))

## 💚 Continuous Integration

- name the one Windows window failure that is not ours ([d8e88c1](https://github.com/stacksjs/system-cleaner/commit/d8e88c1)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- capture why the Windows app exits before opening a window ([bfcec62](https://github.com/stacksjs/system-cleaner/commit/bfcec62)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- test the desktop bundle where it actually runs ([f649da3](https://github.com/stacksjs/system-cleaner/commit/f649da3)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- render the views once, and photograph the Windows window ([8e708e2](https://github.com/stacksjs/system-cleaner/commit/8e708e2)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.5...v0.3.6)

This is the first release with a Windows build. `system-cleaner-windows-x64.zip`
holds the CLI; the desktop app is still macOS-only.

Four things work there — Quick Clean, disk scanning, Developer Junk, and
sending files to the Recycle Bin. Application uninstall, Startup Items,
Privacy, Maintenance and Processes are not implemented yet: the commands that
need them refuse by name and exit non-zero rather than reporting an empty
result, and the matching screens say so instead of rendering as a clean
machine. See [#23](https://github.com/stacksjs/system-cleaner/issues/23).

The Windows binary is unsigned — there is no Authenticode certificate for this
project yet — so SmartScreen will warn the first time you run it.

## ✨ Features

- **vpn**: open the VPN window from the VPN screen ([c69bf7c](https://github.com/stacksjs/system-cleaner/commit/c69bf7c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: a VPN window with one button on it ([c30d039](https://github.com/stacksjs/system-cleaner/commit/c30d039)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **disk**: the Recycle Bin, so the Windows screens can delete as well as scan ([3681f71](https://github.com/stacksjs/system-cleaner/commit/3681f71)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **clean**: a Windows Quick Clean table, and the screen to go with it ([f3b86d2](https://github.com/stacksjs/system-cleaner/commit/f3b86d2)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **vpn**: connect and disconnect from the VPN screen ([7ff2480](https://github.com/stacksjs/system-cleaner/commit/7ff2480)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: measure directories without du, and turn on the two Windows screens that needed it ([2f1ef26](https://github.com/stacksjs/system-cleaner/commit/2f1ef26)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **vpn**: bring the tunnel up and down through the macOS auth prompt ([18ddc56](https://github.com/stacksjs/system-cleaner/commit/18ddc56)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cli**: refuse what the platform cannot do, and build a Windows preview .exe ([1d8a917](https://github.com/stacksjs/system-cleaner/commit/1d8a917)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: VPN screen showing this Mac's tunnel status ([2eddf41](https://github.com/stacksjs/system-cleaner/commit/2eddf41)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: read-only VPN status behind /api/vpn-status ([4874d74](https://github.com/stacksjs/system-cleaner/commit/4874d74)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **app**: show a reason instead of an empty screen where a feature cannot run ([a553aa2](https://github.com/stacksjs/system-cleaner/commit/a553aa2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: let the app say what it cannot do on a platform ([0fce3ad](https://github.com/stacksjs/system-cleaner/commit/0fce3ad)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **cleanup**: give the scanning state a real loading indicator ([8faab3e](https://github.com/stacksjs/system-cleaner/commit/8faab3e)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🐛 Bug Fixes

- **ci**: a smoke test must not prove a refusal with a destructive command ([0baacdc](https://github.com/stacksjs/system-cleaner/commit/0baacdc)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **desktop**: an unsigned build produced an app that could not launch ([1db6da2](https://github.com/stacksjs/system-cleaner/commit/1db6da2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: disk figures from the filesystem, not from df's columns ([db1eb67](https://github.com/stacksjs/system-cleaner/commit/db1eb67)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: Windows names the same directory more than one way ([182b812](https://github.com/stacksjs/system-cleaner/commit/182b812)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))
- **core**: Windows separates paths with either character ([de56f55](https://github.com/stacksjs/system-cleaner/commit/de56f55)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: a prefix is not a containment test ([c76a624](https://github.com/stacksjs/system-cleaner/commit/c76a624)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **ci**: smoke-test the Windows binary without needing an extractor ([4d44457](https://github.com/stacksjs/system-cleaner/commit/4d44457)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **binaries**: archive with what the machine has, and build only what was asked ([e9d3c4c](https://github.com/stacksjs/system-cleaner/commit/e9d3c4c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- close the three blocking findings from the v0.3.6 review ([0b7e8c8](https://github.com/stacksjs/system-cleaner/commit/0b7e8c8)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **desktop**: build:app could not image a DMG on a Mac with the app installed ([1a384f2](https://github.com/stacksjs/system-cleaner/commit/1a384f2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: paint the VPN panel on the first response, not the next poll ([89add9e](https://github.com/stacksjs/system-cleaner/commit/89add9e)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **clean**: stop counting bytes the disk never gave back ([214b92b](https://github.com/stacksjs/system-cleaner/commit/214b92b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **vpn**: probe the CLI from a neutral directory ([0931e32](https://github.com/stacksjs/system-cleaner/commit/0931e32)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: make the delete-safety gate understand the platform it runs on ([7928983](https://github.com/stacksjs/system-cleaner/commit/7928983)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **disk**: let git overrule the pattern before anything is deleted ([1750deb](https://github.com/stacksjs/system-cleaner/commit/1750deb)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cleanup**: refresh after a clean that freed bytes but reported failure ([1489198](https://github.com/stacksjs/system-cleaner/commit/1489198)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 📝 Documentation

- **changelog**: drop the links the generator invented for v0.3.5 ([722dbfb](https://github.com/stacksjs/system-cleaner/commit/722dbfb)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## ✅ Tests

- two cases that had encoded the answer the alias bug produced ([0993ead](https://github.com/stacksjs/system-cleaner/commit/0993ead)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **disk**: verify a recycle against the record that makes a restore possible ([5dd50a1](https://github.com/stacksjs/system-cleaner/commit/5dd50a1)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- close the last three Windows failures ([9693827](https://github.com/stacksjs/system-cleaner/commit/9693827)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- stop the suite assuming POSIX, so the Windows leg reports real signal ([1f0edff](https://github.com/stacksjs/system-cleaner/commit/1f0edff)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **disk**: build the fixture path with the platform separator ([4b81042](https://github.com/stacksjs/system-cleaner/commit/4b81042)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 💚 Continuous Integration

- make the Windows leg blocking, now that it passes ([3c82b27](https://github.com/stacksjs/system-cleaner/commit/3c82b27)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- add a non-blocking Windows leg to find out what actually breaks ([55539c9](https://github.com/stacksjs/system-cleaner/commit/55539c9)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#23](https://github.com/stacksjs/system-cleaner/issues/23))

## 🔧 Chores

- ignore the two generated VPN window scripts ([6ced5b9](https://github.com/stacksjs/system-cleaner/commit/6ced5b9)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.4...v0.3.5)

## 🐛 Bug Fixes

- **dialogs**: re-ask when the bridge loses an answer, by the route that works ([2ef66a2](https://github.com/stacksjs/system-cleaner/commit/2ef66a2)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **api**: forget measured sizes everywhere something is deleted ([836ac71](https://github.com/stacksjs/system-cleaner/commit/836ac71)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **dialogs**: bound the decision timeout and stop swallowing an unreadable answer ([8df0584](https://github.com/stacksjs/system-cleaner/commit/8df0584)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **api**: forget measured sizes when something is deleted ([e8fa993](https://github.com/stacksjs/system-cleaner/commit/e8fa993)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 📝 Documentation

- **changelog**: repair the links the generator invented for v0.3.4 ([032b866](https://github.com/stacksjs/system-cleaner/commit/032b866)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🔧 Chores

- **desktop**: let a build open devtools when asked ([4fef1f2](https://github.com/stacksjs/system-cleaner/commit/4fef1f2)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.3...v0.3.4)

## ✨ Features

- **developer**: find the build output that lives inside projects ([dc39476](https://github.com/stacksjs/system-cleaner/commit/dc39476)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🐛 Bug Fixes

- **developer**: require evidence of a project before offering to delete ([4867105](https://github.com/stacksjs/system-cleaner/commit/4867105)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **core**: make exec's timeout bound the call, not just the shell ([304e013](https://github.com/stacksjs/system-cleaner/commit/304e013)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **ci**: pin the pantry action to a build whose bundled catalog knows bun 1.4.1 ([6b2e0d9](https://github.com/stacksjs/system-cleaner/commit/6b2e0d9)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([pantry-pm/pantry#242](https://github.com/pantry-pm/pantry/issues/242))

## 📝 Documentation

- **changelog**: correct the v0.3.2 notes to what the tag actually shipped ([69d0ee7](https://github.com/stacksjs/system-cleaner/commit/69d0ee7)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## ✅ Tests

- run the 75 cases that were being maintained and never executed ([cbf9512](https://github.com/stacksjs/system-cleaner/commit/cbf9512)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.2...v0.3.3)

## 🐛 Bug Fixes

- **deps**: ask for the bun the release registry can actually serve ([4361ce7](https://github.com/stacksjs/system-cleaner/commit/4361ce7)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## Contributors

- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.1...v0.3.2)

## ✨ Features

- **cleanup**: show a run in progress instead of going quiet ([1eccbe0](https://github.com/stacksjs/system-cleaner/commit/1eccbe0)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🐛 Bug Fixes

- **cleanup**: make the per-row buttons and the Trash toast actually fire ([db37173](https://github.com/stacksjs/system-cleaner/commit/db37173)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **cleanup**: export the click handlers so the buttons can find them ([be4e0c9](https://github.com/stacksjs/system-cleaner/commit/be4e0c9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **dialogs**: ask the host for a yes/no, and read the shape it answers in ([767c0fa](https://github.com/stacksjs/system-cleaner/commit/767c0fa)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **dialogs**: stop the bridge reaping a sheet the user is still reading ([825f308](https://github.com/stacksjs/system-cleaner/commit/825f308)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **updates**: assign `selected` instead of mutating it ([0557b81](https://github.com/stacksjs/system-cleaner/commit/0557b81)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **updates**: stop Deep Scan reporting "0 apps scanned" ([c1405a0](https://github.com/stacksjs/system-cleaner/commit/c1405a0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **updates**: paint the self-update progress track with a token that exists ([236306a](https://github.com/stacksjs/system-cleaner/commit/236306a)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **app**: let the light theme reach the panels, the dashboard and the charts ([0e33605](https://github.com/stacksjs/system-cleaner/commit/0e33605), [900aa5a](https://github.com/stacksjs/system-cleaner/commit/900aa5a)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#20](https://github.com/stacksjs/system-cleaner/issues/20))
- **dashboard**: give Top Processes the same dim tier as the Processes panel ([def505e](https://github.com/stacksjs/system-cleaner/commit/def505e)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 💄 Styles

- **app**: snap spacing to the macOS 4/8pt grid ([2e0b8c9](https://github.com/stacksjs/system-cleaner/commit/2e0b8c9)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#19](https://github.com/stacksjs/system-cleaner/issues/19))

## ✅ Tests

- **xdata**: catch an _exec statement that names a closure-local ([23b1d20](https://github.com/stacksjs/system-cleaner/commit/23b1d20)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🔧 Chores

- **deps**: stacks 0.75.82, with stx pinned to 0.2.382 and desktop to 0.2.383 ([faefe36](https://github.com/stacksjs/system-cleaner/commit/faefe36)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([stacksjs/stx#2040](https://github.com/stacksjs/stx/issues/2040), [stacksjs/stx#2041](https://github.com/stacksjs/stx/issues/2041))
- **buddy**: take the launcher PATH reorder from 0.75.82 ([3d2a520](https://github.com/stacksjs/system-cleaner/commit/3d2a520)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- sync framework defaults to 0.75.82 ([6711df0](https://github.com/stacksjs/system-cleaner/commit/6711df0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- drop the orphaned TopProcesses component ([cfcafc9](https://github.com/stacksjs/system-cleaner/commit/cfcafc9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: stacks 0.74.32, @stacksjs/clapp 0.2.16 ([0555057](https://github.com/stacksjs/system-cleaner/commit/0555057)) _(by [github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot]))_
- **deps**: release runner to macos-26 ([25d5556](https://github.com/stacksjs/system-cleaner/commit/25d5556)) _(by [renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>](https://github.com/renovate[bot]))_
- **deps**: actions/checkout v7, actions/cache v6 ([562b5e6](https://github.com/stacksjs/system-cleaner/commit/562b5e6)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#13](https://github.com/stacksjs/system-cleaner/issues/13), [#14](https://github.com/stacksjs/system-cleaner/issues/14), [#17](https://github.com/stacksjs/system-cleaner/issues/17))
- **deps**: retire Renovate, leave dependency updates to buddy-bot ([b829533](https://github.com/stacksjs/system-cleaner/commit/b829533)) _(by glennmichael123 <gtorregosa@gmail.com>)_ ([#9](https://github.com/stacksjs/system-cleaner/issues/9), [#10](https://github.com/stacksjs/system-cleaner/issues/10), [#6](https://github.com/stacksjs/system-cleaner/issues/6), [#2](https://github.com/stacksjs/system-cleaner/issues/2))

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _[github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>](https://github.com/github-actions[bot])_
- _[renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>](https://github.com/renovate[bot])_
- _glennmichael123 <gtorregosa@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.3.0...v0.3.1)

## ✨ Features

- **settings**: a Settings window, not a sheet over the app ([c7b1c7b](https://github.com/stacksjs/system-cleaner/commit/c7b1c7b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **updates**: SystemCleaner updates itself ([2745573](https://github.com/stacksjs/system-cleaner/commit/2745573)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **desktop**: let the app keep what the user tells it ([7c5f29f](https://github.com/stacksjs/system-cleaner/commit/7c5f29f)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- **deps**: catch a lockfile written by the wrong Bun ([c5109d3](https://github.com/stacksjs/system-cleaner/commit/c5109d3)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: craft-native.org 0.0.90, which the Settings window needs ([e54beb1](https://github.com/stacksjs/system-cleaner/commit/e54beb1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.74.29, for the craft and stx the Settings window needs ([95f3956](https://github.com/stacksjs/system-cleaner/commit/95f3956)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.74.28, which fixes the release this app hit ([863a6c0](https://github.com/stacksjs/system-cleaner/commit/863a6c0)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.2.2...v0.3.0)

## ✨ Features

- **window**: one material behind the whole window ([0bcd527](https://github.com/stacksjs/system-cleaner/commit/0bcd527)) _(by Chris <chrisbreuer93@gmail.com>)_
- **topnav**: the four errands become the menu the profile chip opens ([038004d](https://github.com/stacksjs/system-cleaner/commit/038004d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: move the errands to the top strip, lead the rail with Quick Clean ([f13c361](https://github.com/stacksjs/system-cleaner/commit/f13c361)) _(by Chris <chrisbreuer93@gmail.com>)_
- browser extension audit, duplicate finder, privacy keep-list and schedule work ([e4c6b58](https://github.com/stacksjs/system-cleaner/commit/e4c6b58)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: fold the Uninstaller into an Applications screen, lift Privacy and Schedule into a top strip ([e3ae93e](https://github.com/stacksjs/system-cleaner/commit/e3ae93e)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **disk**: measure the whole home directory, not the part a walk reached ([45ecf14](https://github.com/stacksjs/system-cleaner/commit/45ecf14)) _(by Chris <chrisbreuer93@gmail.com>)_
- **brand**: draw the mark inline, so dark mode can reach it ([bb4571f](https://github.com/stacksjs/system-cleaner/commit/bb4571f)) _(by Chris <chrisbreuer93@gmail.com>)_ ([#20242](https://github.com/stacksjs/system-cleaner/issues/20242))
- **app**: turn on the SPA router so navigation stops rebuilding the shell ([9c63b6f](https://github.com/stacksjs/system-cleaner/commit/9c63b6f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: pin one @stacksjs/stx so builds use the version we ship ([175fea3](https://github.com/stacksjs/system-cleaner/commit/175fea3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: the window-controls reserve already includes its own inset ([3ae41c0](https://github.com/stacksjs/system-cleaner/commit/3ae41c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **test**: ask the icon rules of this project's source, not of bundled output ([8304008](https://github.com/stacksjs/system-cleaner/commit/8304008)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: get the top strip off Craft's toolbar and onto the lights' line ([59d3169](https://github.com/stacksjs/system-cleaner/commit/59d3169)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: let the window recede when it is not the one in front ([e95b9fc](https://github.com/stacksjs/system-cleaner/commit/e95b9fc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: take the Craft runtime built against a current macOS SDK ([86540bf](https://github.com/stacksjs/system-cleaner/commit/86540bf)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: ship a runtime whose window buttons match the system ([71045d3](https://github.com/stacksjs/system-cleaner/commit/71045d3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: make actions visibly finish — blank toasts, Clean Selected, traffic lights ([d04a993](https://github.com/stacksjs/system-cleaner/commit/d04a993)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: build the two generated inputs the test job reads off disk ([ec68b1d](https://github.com/stacksjs/system-cleaner/commit/ec68b1d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- **settings**: name the release the appearance runtime actually lands in ([a322b6a](https://github.com/stacksjs/system-cleaner/commit/a322b6a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: correct what the runtime capability check actually fixes ([5e39a10](https://github.com/stacksjs/system-cleaner/commit/5e39a10)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💄 Styles

- **app**: start every page's header six pixels higher ([9892c77](https://github.com/stacksjs/system-cleaner/commit/9892c77)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: write bun.lock with the Bun this repo declares ([db501b4](https://github.com/stacksjs/system-cleaner/commit/db501b4)) _(by Chris <chrisbreuer93@gmail.com>)_
- update deps ([f1074f2](https://github.com/stacksjs/system-cleaner/commit/f1074f2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: craft-native.org 0.0.86, so the toolbar row is reserved ([c4b55e3](https://github.com/stacksjs/system-cleaner/commit/c4b55e3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: @stacksjs/stx 0.2.257, injecting browser imports on the include path ([6b1fec6](https://github.com/stacksjs/system-cleaner/commit/6b1fec6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: @stacksjs/stx 0.2.256 ([aa1cd5b](https://github.com/stacksjs/system-cleaner/commit/aa1cd5b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: @stacksjs/stx 0.2.252, so SPA-navigated lists render ([ba91fa1](https://github.com/stacksjs/system-cleaner/commit/ba91fa1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: @stacksjs/stx 0.2.251, which keeps container scripts across a nav ([4065e50](https://github.com/stacksjs/system-cleaner/commit/4065e50)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.73.3, which minifies the desktop launcher ([4947014](https://github.com/stacksjs/system-cleaner/commit/4947014)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.2.1...v0.2.2)

## 🐛 Bug Fixes

- **desktop**: generate the migrations the bundle build assumed were there ([1df5186](https://github.com/stacksjs/system-cleaner/commit/1df5186)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.2.0...v0.2.1)

## 🐛 Bug Fixes

- **ci**: hand the signing certificate to the name the action reads ([0b5c019](https://github.com/stacksjs/system-cleaner/commit/0b5c019)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.1.3...v0.2.0)

## ✨ Features

- **cleanup**: find the 30 GB Quick Clean was walking past ([9dd983f](https://github.com/stacksjs/system-cleaner/commit/9dd983f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: the menubar, with the app menu it was missing ([73cc2e5](https://github.com/stacksjs/system-cleaner/commit/73cc2e5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: app menu with per-screen shortcuts, and notify long scans ([e9d7bb2](https://github.com/stacksjs/system-cleaner/commit/e9d7bb2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: native folder picker and pasteboard ([145aad4](https://github.com/stacksjs/system-cleaner/commit/145aad4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: native alerts for every destructive action ([c71c7a2](https://github.com/stacksjs/system-cleaner/commit/c71c7a2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: right-click a segment for a native menu ([89276db](https://github.com/stacksjs/system-cleaner/commit/89276db)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: put the Mac's own window buttons in the app's chrome ([0bc79f2](https://github.com/stacksjs/system-cleaner/commit/0bc79f2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: show what a scan is doing, and say when it is blocked ([c1fe0ec](https://github.com/stacksjs/system-cleaner/commit/c1fe0ec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: find and bulk-delete large files, and ship a real macOS app ([1f75899](https://github.com/stacksjs/system-cleaner/commit/1f75899)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **ci**: attach the DMG the release job was silently dropping ([172ca26](https://github.com/stacksjs/system-cleaner/commit/172ca26)) _(by Chris <chrisbreuer93@gmail.com>)_
- **system**: the app detail panel collapsed in a narrow window ([a9de6f6](https://github.com/stacksjs/system-cleaner/commit/a9de6f6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: the Updates page, the CPU bars, and the numbers around them ([badb79a](https://github.com/stacksjs/system-cleaner/commit/badb79a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: sign with entitlements, and a mark that says what the app does ([2be958f](https://github.com/stacksjs/system-cleaner/commit/2be958f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: drop accelerators the menu does not honour ([530111f](https://github.com/stacksjs/system-cleaner/commit/530111f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cleanup**: one gated cache silently stopped the whole clean ([3a534c6](https://github.com/stacksjs/system-cleaner/commit/3a534c6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scans**: leaving a screen threw away the scan it had started ([1b71906](https://github.com/stacksjs/system-cleaner/commit/1b71906)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: a truncated scan reported false proportions, not partial ones ([bd3fd96](https://github.com/stacksjs/system-cleaner/commit/bd3fd96)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cleanup**: spend the danger colour where the danger is ([9a699bd](https://github.com/stacksjs/system-cleaner/commit/9a699bd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **large-files**: stop presenting zeros as findings ([c7b19fa](https://github.com/stacksjs/system-cleaner/commit/c7b19fa)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: a wedged scan leaked a process per attempt ([36c1d32](https://github.com/stacksjs/system-cleaner/commit/36c1d32)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: make Scan Disk work, and say which macOS beta you are on ([334eede](https://github.com/stacksjs/system-cleaner/commit/334eede)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: leave the traffic lights to the platform ([0e9a38a](https://github.com/stacksjs/system-cleaner/commit/0e9a38a)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- **desktop**: one binary instead of three, and 130 MB less of it ([9af6811](https://github.com/stacksjs/system-cleaner/commit/9af6811)) _(by Chris <chrisbreuer93@gmail.com>)_

## ♻️ Code Refactoring

- **desktop**: use the desktop package instead of reimplementing it ([be691a7](https://github.com/stacksjs/system-cleaner/commit/be691a7)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- **marketing**: reshoot the showcase, which was two designs out of date ([dcdc99e](https://github.com/stacksjs/system-cleaner/commit/dcdc99e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **disk**: the walker is not the bottleneck, and here is the measurement ([c5bea2d](https://github.com/stacksjs/system-cleaner/commit/c5bea2d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 👷 Build System

- ship signed Craft 0.0.81 runtime ([0bf0def](https://github.com/stacksjs/system-cleaner/commit/0bf0def)) _(by Chris <chrisbreuer93@gmail.com>)_
- track craft 0.0.80 ([8ca436a](https://github.com/stacksjs/system-cleaner/commit/8ca436a)) _(by Chris <chrisbreuer93@gmail.com>)_
- track craft 0.0.79, which carries the native context menu ([60c6bfe](https://github.com/stacksjs/system-cleaner/commit/60c6bfe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **desktop**: package the app with buddy instead of around it ([3f66d3b](https://github.com/stacksjs/system-cleaner/commit/3f66d3b)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- install the pantry action that can actually install craft ([d48de74](https://github.com/stacksjs/system-cleaner/commit/d48de74)) _(by Chris <chrisbreuer93@gmail.com>)_
- deliver the Mac App Store build from the release tag ([37a561d](https://github.com/stacksjs/system-cleaner/commit/37a561d)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: craft 0.0.83, now that the registry has it ([a80e390](https://github.com/stacksjs/system-cleaner/commit/a80e390)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: update Stacks to 0.72.103 ([2e23b9b](https://github.com/stacksjs/system-cleaner/commit/2e23b9b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: follow the dashboard's window-controls comments ([448c412](https://github.com/stacksjs/system-cleaner/commit/448c412)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([cb72933](https://github.com/stacksjs/system-cleaner/commit/cb72933)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⏪ Reverts

- **desktop**: stop replacing the menubar, which cost more than it added ([a663457](https://github.com/stacksjs/system-cleaner/commit/a663457)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.1.2...v0.1.3)

## 🐛 Bug Fixes

- **cli**: report the released version ([ecc8bbf](https://github.com/stacksjs/system-cleaner/commit/ecc8bbf)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/stacksjs/system-cleaner/compare/v0.1.1...v0.1.2)

## 💚 Continuous Integration

- let the pantry action own the release ([674fc4b](https://github.com/stacksjs/system-cleaner/commit/674fc4b)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.1.1

## ✨ Features

- **marketing**: surface use cases on the home page ([658e90e](https://github.com/stacksjs/system-cleaner/commit/658e90e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **marketing**: add a Use cases mega menu to the nav ([d93ff85](https://github.com/stacksjs/system-cleaner/commit/d93ff85)) _(by Chris <chrisbreuer93@gmail.com>)_
- **marketing**: add the use case catalog and pages ([e05fcf8](https://github.com/stacksjs/system-cleaner/commit/e05fcf8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **marketing**: land the pending site refresh ([cf9b0cb](https://github.com/stacksjs/system-cleaner/commit/cf9b0cb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **clean**: cover Zig, Deno, Swift PM, and sccache caches ([b2f79e2](https://github.com/stacksjs/system-cleaner/commit/b2f79e2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: replace the source list with an icon rail ([ca75da3](https://github.com/stacksjs/system-cleaner/commit/ca75da3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: give the activity chart real labelled axes ([ae7ea1b](https://github.com/stacksjs/system-cleaner/commit/ae7ea1b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **marketing**: rebuild product showcase ([14bebb7](https://github.com/stacksjs/system-cleaner/commit/14bebb7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: configure shared Hetzner production ([34ef295](https://github.com/stacksjs/system-cleaner/commit/34ef295)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: launch SystemCleaner marketing and macOS shell ([0626c31](https://github.com/stacksjs/system-cleaner/commit/0626c31)) _(by Chris <chrisbreuer93@gmail.com>)_
- **workers**: reuse disk-scan worker across requests ([4ca571a](https://github.com/stacksjs/system-cleaner/commit/4ca571a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **routes**: add cached data APIs and tiered updates check ([7f32614](https://github.com/stacksjs/system-cleaner/commit/7f32614)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: add caching, update detection, and fast app listing ([a306614](https://github.com/stacksjs/system-cleaner/commit/a306614)) _(by Chris <chrisbreuer93@gmail.com>)_
- **crosswind**: add config with Apple-system design tokens, migrate TopProcesses ([c9d1f09](https://github.com/stacksjs/system-cleaner/commit/c9d1f09)) _(by Chris <chrisbreuer93@gmail.com>)_
- **core**: add input sanitizers + binary-plist support + execSyncResult ([c4e41ea](https://github.com/stacksjs/system-cleaner/commit/c4e41ea)) _(by Chris <chrisbreuer93@gmail.com>)_
- harden dev wrapper to also clear stale broadcast port ([6180d70](https://github.com/stacksjs/system-cleaner/commit/6180d70)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **marketing**: only promise what the app and the build actually do ([2ab4bdd](https://github.com/stacksjs/system-cleaner/commit/2ab4bdd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: answer a refused process kill with 403 ([51cb19e](https://github.com/stacksjs/system-cleaner/commit/51cb19e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: read health and startup counts through methods ([d20d391](https://github.com/stacksjs/system-cleaner/commit/d20d391)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: safelist the icon classes bound at runtime ([4f104b2](https://github.com/stacksjs/system-cleaner/commit/4f104b2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: seed disk panel labels from data attributes ([927fcd2](https://github.com/stacksjs/system-cleaner/commit/927fcd2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: move remaining panels onto the theme tokens ([bac9d26](https://github.com/stacksjs/system-cleaner/commit/bac9d26)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: stop the disk scan totals rendering with quotes ([982d41a](https://github.com/stacksjs/system-cleaner/commit/982d41a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: render the system app list again ([62e5d48](https://github.com/stacksjs/system-cleaner/commit/62e5d48)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: close the dashboard card grid gaps ([608a13b](https://github.com/stacksjs/system-cleaner/commit/608a13b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: report boot volume usage in consistent units ([71289be](https://github.com/stacksjs/system-cleaner/commit/71289be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: unify sidebar iconography on a single blue tint ([8c53c7d](https://github.com/stacksjs/system-cleaner/commit/8c53c7d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: align macos shell and identity ([f7665fb](https://github.com/stacksjs/system-cleaner/commit/f7665fb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **database**: migrate durable production storage ([09cb47e](https://github.com/stacksjs/system-cleaner/commit/09cb47e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **stx**: render app panels as native components ([2a9ba8f](https://github.com/stacksjs/system-cleaner/commit/2a9ba8f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: harden native app runtime states ([b81e6f6](https://github.com/stacksjs/system-cleaner/commit/b81e6f6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **tls**: serialize managed certificate issuance ([d9ef690](https://github.com/stacksjs/system-cleaner/commit/d9ef690)) _(by Chris <chrisbreuer93@gmail.com>)_
- **runtime**: align Bun config dependencies ([6a825e4](https://github.com/stacksjs/system-cleaner/commit/6a825e4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: require durable shared state support ([d727da0](https://github.com/stacksjs/system-cleaner/commit/d727da0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **lint**: trash unused-vars false-pos; dev regex non-cap; shoot top-level-await ([408c2d0](https://github.com/stacksjs/system-cleaner/commit/408c2d0)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- pickier cleanup (link: deps to ^x.y.z, scanner.ts quotes disable) + kebab staged-lint ([36b6372](https://github.com/stacksjs/system-cleaner/commit/36b6372)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **brittleness**: dsstore mount fences, dynamic vm_stat page size, exact cask match, worker validation ([ca15eb8](https://github.com/stacksjs/system-cleaner/commit/ca15eb8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: close fetch error holes, hide misleading 'demo' buttons, fix updates page ([4ad29e6](https://github.com/stacksjs/system-cleaner/commit/4ad29e6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **packages**: orphans cap, trash fallback, AppleScript escape, scanner heap, cleaner accuracy, honest disk I/O ([2645be5](https://github.com/stacksjs/system-cleaner/commit/2645be5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **api**: close shell injection + path traversal holes in HTTP routes ([d425e7d](https://github.com/stacksjs/system-cleaner/commit/d425e7d)) _(by Chris <chrisbreuer93@gmail.com>)_
- add setup-bun to publish-commit job ([5bbd6bf](https://github.com/stacksjs/system-cleaner/commit/5bbd6bf)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- resolve lint errors ([0d55870](https://github.com/stacksjs/system-cleaner/commit/0d55870)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- **ui**: fetch heavy page data client-side after load ([6933170](https://github.com/stacksjs/system-cleaner/commit/6933170)) _(by Chris <chrisbreuer93@gmail.com>)_
- **monitor**: list processes with ps -Arc instead of ps aux ([b6e8312](https://github.com/stacksjs/system-cleaner/commit/b6e8312)) _(by Chris <chrisbreuer93@gmail.com>)_

## ♻️ Code Refactoring

- migrate x-text/:text bindings to {{ }} interpolation (#12) ([a1fb5a3](https://github.com/stacksjs/system-cleaner/commit/a1fb5a3)) _(by Glenn Michael Torregosa <gtorregosa@gmail.com>)_ ([#11](https://github.com/stacksjs/system-cleaner/issues/11), [#12](https://github.com/stacksjs/system-cleaner/issues/12), [#12](https://github.com/stacksjs/system-cleaner/issues/12), [#1748](https://github.com/stacksjs/system-cleaner/issues/1748))

## 💄 Styles

- **app**: replace the emoji iconography with Framework7 glyphs ([ec2ebe0](https://github.com/stacksjs/system-cleaner/commit/ec2ebe0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **marketing**: style the use case pages ([6ec10f7](https://github.com/stacksjs/system-cleaner/commit/6ec10f7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **app**: let the rail share the content canvas ([b916e72](https://github.com/stacksjs/system-cleaner/commit/b916e72)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- scope the runner and cover the catalogs, chart, and clean targets ([cfcd979](https://github.com/stacksjs/system-cleaner/commit/cfcd979)) _(by Chris <chrisbreuer93@gmail.com>)_
- **visual**: cover the use case routes in screenshot proof ([3d681aa](https://github.com/stacksjs/system-cleaner/commit/3d681aa)) _(by Chris <chrisbreuer93@gmail.com>)_
- **visual**: cover the marketing routes in screenshot proof ([3252205](https://github.com/stacksjs/system-cleaner/commit/3252205)) _(by Chris <chrisbreuer93@gmail.com>)_
- **visual**: expand responsive screenshot proof ([c3770ec](https://github.com/stacksjs/system-cleaner/commit/c3770ec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **visual**: capture production launch ([528f58c](https://github.com/stacksjs/system-cleaner/commit/528f58c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- give the linter a scope so CI can pass ([568a464](https://github.com/stacksjs/system-cleaner/commit/568a464)) _(by Chris <chrisbreuer93@gmail.com>)_
- make the release workflow actually produce a release ([939965e](https://github.com/stacksjs/system-cleaner/commit/939965e)) _(by Chris <chrisbreuer93@gmail.com>)_
- drop redundant setup-bun (pantry installs bun via deps.yaml) ([b8941c4](https://github.com/stacksjs/system-cleaner/commit/b8941c4)) _(by glennmichael123 <gtorregosa@gmail.com>)_

## 🔧 Chores

- **framework**: update Stacks to 0.70.258 ([fef41b8](https://github.com/stacksjs/system-cleaner/commit/fef41b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: adopt package-based Stacks runtime ([92dcdcd](https://github.com/stacksjs/system-cleaner/commit/92dcdcd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: declare bun ^1.3.14 in deps.yaml ([34918a2](https://github.com/stacksjs/system-cleaner/commit/34918a2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: refresh bun.lock to pick up pickier 0.1.37 ([477b1c4](https://github.com/stacksjs/system-cleaner/commit/477b1c4)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: bump stx and ts-cloud packages to latest ([4a12735](https://github.com/stacksjs/system-cleaner/commit/4a12735)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **config**: move stx.config.ts to config/stx.ts ([dad890c](https://github.com/stacksjs/system-cleaner/commit/dad890c)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **config**: move crosswind.config.ts to config/crosswind.ts ([1c5fb4e](https://github.com/stacksjs/system-cleaner/commit/1c5fb4e)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: refresh bun.lock to pick up pickier 0.1.35 ([daaf078](https://github.com/stacksjs/system-cleaner/commit/daaf078)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: refresh bun.lock to pick up pickier 0.1.33 ([68f6dce](https://github.com/stacksjs/system-cleaner/commit/68f6dce)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: refresh bun.lock to pick up @stacksjs/logsmith 0.2.3 ([36a8940](https://github.com/stacksjs/system-cleaner/commit/36a8940)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: refresh bun.lock to pick up buddy-bot 0.9.20 ([8060967](https://github.com/stacksjs/system-cleaner/commit/8060967)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([cfe97a2](https://github.com/stacksjs/system-cleaner/commit/cfe97a2)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: sync pantry.lock with package.json version pins ([15e167e](https://github.com/stacksjs/system-cleaner/commit/15e167e)) _(by Chris <chrisbreuer93@gmail.com>)_
- tune dev workflow and CLI update detection ([0a67b24](https://github.com/stacksjs/system-cleaner/commit/0a67b24)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: bump @stacksjs/bun-router to ^0.0.14, @stacksjs/ts-validation to ^0.5.0 ([e7596a3](https://github.com/stacksjs/system-cleaner/commit/e7596a3)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- **deps**: bump better-dx to ^0.2.15 ([0d2fbf4](https://github.com/stacksjs/system-cleaner/commit/0d2fbf4)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- gitignore dist/, untrack the crosswind.css build artifact ([4647dc6](https://github.com/stacksjs/system-cleaner/commit/4647dc6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dev**: scripts/dev.ts falls back to bun-hoisted stx when pantry is missing ([8837d34](https://github.com/stacksjs/system-cleaner/commit/8837d34)) _(by Chris <chrisbreuer93@gmail.com>)_
- **infra**: wire up tsconfig + bun:test, fix existing typecheck holes ([fbe515a](https://github.com/stacksjs/system-cleaner/commit/fbe515a)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([23bd123](https://github.com/stacksjs/system-cleaner/commit/23bd123)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([7a8f271](https://github.com/stacksjs/system-cleaner/commit/7a8f271)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: bump actions/checkout to v6, actions/cache to v5 ([753a81b](https://github.com/stacksjs/system-cleaner/commit/753a81b)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- refresh bun.lock to pick up bun-plugin-dtsx@0.9.18 ([f767441](https://github.com/stacksjs/system-cleaner/commit/f767441)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- wip ([57f24a8](https://github.com/stacksjs/system-cleaner/commit/57f24a8)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- refresh bun.lock and apply pickier --fix ([728c609](https://github.com/stacksjs/system-cleaner/commit/728c609)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- refresh bun.lock ([cd450a9](https://github.com/stacksjs/system-cleaner/commit/cd450a9)) _(by glennmichael123 <gtorregosa@gmail.com>)_
- fresh install to pick up dtsx 0.9.14 and bunfig 0.15.9 ([043f786](https://github.com/stacksjs/system-cleaner/commit/043f786)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- fresh install to pick up pickier 0.1.21 ([454befe](https://github.com/stacksjs/system-cleaner/commit/454befe)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- gitignore pantry directory ([cad00fd](https://github.com/stacksjs/system-cleaner/commit/cad00fd)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- auto-fix lint errors ([9e7af9f](https://github.com/stacksjs/system-cleaner/commit/9e7af9f)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- gitignore .stx directory ([4622315](https://github.com/stacksjs/system-cleaner/commit/4622315)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- minor updates ([3cd4786](https://github.com/stacksjs/system-cleaner/commit/3cd4786)) _(by chrisbreuer <chrisbreuer93@gmail.com>)_
- wip ([faa2e81](https://github.com/stacksjs/system-cleaner/commit/faa2e81)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([72fe0b5](https://github.com/stacksjs/system-cleaner/commit/72fe0b5)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c71a3a8](https://github.com/stacksjs/system-cleaner/commit/c71a3a8)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ce1b44d](https://github.com/stacksjs/system-cleaner/commit/ce1b44d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([825dd5d](https://github.com/stacksjs/system-cleaner/commit/825dd5d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([31e0a2b](https://github.com/stacksjs/system-cleaner/commit/31e0a2b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([2c6eb1e](https://github.com/stacksjs/system-cleaner/commit/2c6eb1e)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([521d391](https://github.com/stacksjs/system-cleaner/commit/521d391)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([3513948](https://github.com/stacksjs/system-cleaner/commit/3513948)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([ad30e6c](https://github.com/stacksjs/system-cleaner/commit/ad30e6c)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([67b9c52](https://github.com/stacksjs/system-cleaner/commit/67b9c52)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([250090d](https://github.com/stacksjs/system-cleaner/commit/250090d)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([b790249](https://github.com/stacksjs/system-cleaner/commit/b790249)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([a81c7b9](https://github.com/stacksjs/system-cleaner/commit/a81c7b9)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([c657265](https://github.com/stacksjs/system-cleaner/commit/c657265)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([1838ea1](https://github.com/stacksjs/system-cleaner/commit/1838ea1)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([847a3c7](https://github.com/stacksjs/system-cleaner/commit/847a3c7)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([3098306](https://github.com/stacksjs/system-cleaner/commit/3098306)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
- _Glenn Michael Torregosa <gtorregosa@gmail.com>_
- _chrisbreuer <chrisbreuer93@gmail.com>_
- _glennmichael123 <gtorregosa@gmail.com>_
