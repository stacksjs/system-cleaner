window.updatesXData = function (lazy = false) {
  return {
    loading: true,
    // A live check is still running. What is on screen may be from the last one.
    checkingRemote: false,
    // Why the last check failed, or '' when it answered.
    checkError: '',
    // What became of asking each source: see SourceState in
    // routes/updates-check.ts. An empty list is good news only for 'ok'.
    sources: { system: 'unchecked', brew: 'unchecked', pantry: 'unchecked', apps: 'unchecked' },
    // The running upgrade behind each row, by row key.
    jobs: {},
    fullScan: false,
    brewFormulae: [],
    brewCasks: [],
    pantryOutdated: [],
    pantryPackages: [],
    pantryTrackedCount: 0,
    desktopApps: [],
    desktopOutdated: [],
    systemUpdates: [],
    clToolsInfo: { installed: false, version: null, installPath: null },
    macosVersion: null,
    macosRelease: null,

    // On a beta the marketing version never moves — 27.0 upgrades to 27.0 —
    // so the build is the only thing that says which beta is installed and
    // which one is on offer.
    installedLabel() {
      if (this.macosRelease && this.macosRelease.label) return this.macosRelease.label
      return this.macosVersion || ''
    },
    isBetaRelease() {
      return !!(this.macosRelease && this.macosRelease.beta)
    },
    upgradeLabel(upd) {
      if (!upd || upd.kind !== 'macos') return upd && upd.version ? upd.version : ''
      var to = upd.buildVersion ? upd.version + ' (' + upd.buildVersion + ')' : upd.version
      var from = this.installedLabel()
      return from ? from + '  \u2192  ' + to : to
    },
    updateScanCached: true,
    updateScannedAt: null,
    selected: [],
    updating: {},
    updatingAll: false,
    updated: {},
    loadSeq: 0,
    appFilter: 'all',
    appSearch: '',

    init() {
      if (!lazy) this.resumeJobs()
      if (!lazy || this.$el?.closest('[data-pane="software-update"]')?.hasAttribute('data-active')) {
        this.loadUpdates(false, false)
        return
      }
      document.addEventListener('systemcleaner:settings-software-update', () => this.loadUpdates(false, false), { once: true })
    },

    // When the machine was last scanned for everything that is not this app.
    // Null until the first check answers, and "Not yet" is the honest reading
    // of that rather than an empty cell.
    lastCheckedLabel() {
      if (!this.updateScannedAt) return 'Not yet'
      var when = new Date(this.updateScannedAt)
      return Number.isNaN(when.getTime()) ? 'Not yet' : when.toLocaleString()
    },

    systemOutdatedCount() {
      return this.systemUpdates.length
    },

    remainingBrewFormulae() {
      var self = this
      return this.brewFormulae.filter(function (f) { return !self.isUpdated(f.name) })
    },

    remainingBrewCasks() {
      var self = this
      return this.brewCasks.filter(function (c) { return !self.isUpdated('cask:' + c.name) })
    },

    remainingPantryOutdated() {
      var self = this
      return this.pantryOutdated.filter(function (p) { return !self.isUpdated('pantry:' + p.name) })
    },

    remainingDesktopOutdated() {
      var self = this
      return this.desktopOutdated.filter(function (a) { return !a.caskToken || !self.isUpdated('cask:' + a.caskToken) })
    },

    totalOutdated() {
      // An app installed as a cask is in both lists and is one update.
      var casks = this.remainingBrewCasks().map(function (c) { return c.name })
      return this.remainingBrewFormulae().length
        + casks.length
        + this.remainingPantryOutdated().length
        + this.remainingDesktopOutdated().filter(function (a) { return !a.caskToken || casks.indexOf(a.caskToken) === -1 }).length
        + this.systemUpdates.length
    },

    // The line under a source's number. '' when the number speaks for itself.
    sourceNote(source) {
      var state = this.sources[source]
      if (state === 'ok') return ''
      if (state === 'missing') return source === 'apps' ? 'Needs Homebrew to look up versions' : 'Not installed'
      if (state === 'failed') return 'Could not check'
      if (state === 'empty') return 'Nothing to check'
      if (state === 'unavailable') return 'Not available in this edition'
      return this.checkingRemote ? 'Checking\u2026' : 'Not checked'
    },

    // A dash where nothing was counted, never a reassuring zero.
    sourceCount(source, count) {
      return count > 0 || this.sources[source] === 'ok' ? String(count) : '\u2013'
    },

    sourceColor(source, count) {
      if (count > 0) return 'color: var(--orange)'
      return this.sources[source] === 'ok' ? 'color: var(--green)' : 'color: var(--tertiary)'
    },

    // For the Settings rows, which have one line each.
    sourceLine(source, count) {
      if (this.loading) return 'Checking\u2026'
      if (count > 0) return count + ' outdated'
      return this.sourceNote(source) || 'Up to date'
    },

    // Sources that were asked and did not answer, in words.
    failedSources() {
      var names = { system: 'macOS', brew: 'Homebrew', pantry: 'Pantry', apps: 'installed apps' }
      var self = this
      return Object.keys(names).filter(function (key) { return self.sources[key] === 'failed' }).map(function (key) { return names[key] })
    },

    problem() {
      if (this.checkError) return 'The update check failed: ' + this.checkError
      var failed = this.failedSources()
      return failed.length > 0 ? 'Could not check ' + failed.join(', ') + '.' : ''
    },

    // Nothing waiting, and every source that can answer has.
    allClear() {
      var self = this
      return !this.loading && !this.checkingRemote && !this.checkError && this.totalOutdated() === 0
        && Object.keys(this.sources).every(function (key) { return self.sources[key] !== 'failed' && self.sources[key] !== 'unchecked' })
    },

    brewTotal() {
      return this.remainingBrewFormulae().length + this.remainingBrewCasks().length
    },

    filteredDesktopApps() {
      var f = this.appFilter
      var q = (this.appSearch || '').trim().toLowerCase()
      return this.desktopApps.filter(function (app) {
        if (q && String(app.name || '').toLowerCase().indexOf(q) === -1) return false
        if (f === 'outdated') return app.updateAvailable
        if (f === 'uptodate') return !app.updateAvailable && app.source !== 'unknown' && app.source !== 'mas'
        return true
      })
    },

    allBrewKeys() {
      return this.remainingBrewFormulae()
        .filter(function (f) { return !f.pinned })
        .map(function (f) { return f.name })
        .concat(this.remainingBrewCasks().map(function (c) { return 'cask:' + c.name }))
    },

    allBrewSelected() {
      var keys = this.allBrewKeys()
      if (keys.length === 0) return false
      var self = this
      return keys.every(function (k) { return self.isOn(k) })
    },

    // Pantry and installed apps are not asked in every pass. One that was not
    // keeps the answer already on screen instead of emptying it.
    applyData(data) {
      var next = data.sources || this.sources
      var keepPantry = next.pantry === 'unchecked' && this.sources.pantry !== 'unchecked'
      var keepApps = next.apps === 'unchecked' && this.sources.apps !== 'unchecked'
      this.sources = {
        system: next.system,
        brew: next.brew,
        pantry: keepPantry ? this.sources.pantry : next.pantry,
        apps: keepApps ? this.sources.apps : next.apps,
      }
      this.brewFormulae = data.brewFormulae || []
      this.brewCasks = data.brewCasks || []
      if (!keepPantry) this.pantryOutdated = data.pantryOutdated || []
      this.pantryPackages = data.pantryPackages || []
      this.pantryTrackedCount = data.pantryTrackedCount != null
        ? data.pantryTrackedCount
        : (data.pantryPackages || []).length
      if (!keepApps) {
        this.desktopApps = data.desktopApps || []
        this.desktopOutdated = data.desktopOutdated || []
      }
      this.systemUpdates = data.systemUpdates || []
      this.clToolsInfo = data.clToolsInfo || { installed: false, version: null, installPath: null }
      this.macosVersion = data.macosVersion || null
      this.macosRelease = data.macosRelease || null
      this.updateScanCached = data.updateScanCached !== false
      this.updateScannedAt = data.updateScannedAt || null
      this.syncUpdatesBadge()
    },

    // Only a finished check is remembered, so neither an error nor half an
    // answer is shown again on the next visit.
    persistCache(cacheKey) {
      if (this.checkError || this.failedSources().length > 0 || this.sources.apps === 'unchecked') return
      try {
        var self = this
        localStorage.setItem(cacheKey || 'sc-updates-v3-quick', JSON.stringify({
          at: Date.now(),
          data: {
            sources: this.sources,
            brewFormulae: this.remainingBrewFormulae(),
            brewCasks: this.remainingBrewCasks(),
            pantryOutdated: this.remainingPantryOutdated(),
            pantryPackages: this.pantryPackages,
            pantryTrackedCount: this.pantryTrackedCount,
            desktopApps: this.desktopApps.map(function (app) {
              return app.caskToken && self.isUpdated('cask:' + app.caskToken)
                ? Object.assign({}, app, { updateAvailable: false, version: app.latestVersion || app.version })
                : app
            }),
            desktopOutdated: this.remainingDesktopOutdated(),
            systemUpdates: this.systemUpdates,
            clToolsInfo: this.clToolsInfo,
            macosVersion: this.macosVersion,
            macosRelease: this.macosRelease,
            updateScanCached: this.updateScanCached,
            updateScannedAt: this.updateScannedAt,
          },
        }))
      } catch (e) {}
    },

    syncUpdatesBadge() {
      var total = this.totalOutdated()
      document.querySelectorAll('[data-updates-badge]').forEach(function (badge) {
        if (total > 0) {
          badge.textContent = String(total)
          badge.hidden = false
        } else {
          badge.textContent = ''
          badge.hidden = true
        }
      })
    },

    askForUpdates(body) {
      return fetch('/api/updates-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(function (r) {
        return r.json().catch(function () { return {} }).then(function (data) {
          if (!r.ok || !data.success) throw new Error(data.error || 'the local agent answered ' + r.status)
          return data
        })
      })
    },

    // What is already known shows at once: the last hour's answer, then what the
    // agent has in memory. Two live passes run beside it, a quick one for macOS,
    // Homebrew and Pantry and a full one that adds installed apps.
    loadUpdates(fullScan, forceRefresh) {
      var self = this
      var seq = ++this.loadSeq
      var useFullScan = !!fullScan
      var bustCache = !!forceRefresh
      var cacheKey = 'sc-updates-v3-' + (useFullScan ? 'full' : 'quick')
      var live = false
      var answered = this.sources.system !== 'unchecked'

      this.fullScan = useFullScan
      this.checkingRemote = true
      this.checkError = ''
      if (!answered) this.loading = true

      if (!bustCache) {
        try {
          var cached = JSON.parse(localStorage.getItem(cacheKey) || localStorage.getItem('sc-updates-v3-full') || localStorage.getItem('sc-updates-v3-quick') || 'null')
          if (cached && cached.data && Date.now() - cached.at < 60 * 60 * 1000) {
            this.applyData(cached.data)
            this.loading = false
          }
        } catch (e) {}
        this.askForUpdates({ tier: 'quick', localOnly: true })
          .then(function (data) {
            if (seq !== self.loadSeq || live) return
            self.applyData(data)
            self.loading = false
          })
          .catch(function () {})
      }

      var quick = this.askForUpdates({ fullScan: useFullScan, forceRefresh: bustCache, tier: 'quick' })
        .then(function (data) {
          if (seq !== self.loadSeq || live) return
          live = true
          self.applyData(data)
          self.loading = false
        })
        // The full pass asks the same sources and reports what went wrong.
        .catch(function () {})

      var full = this.askForUpdates({ fullScan: useFullScan, forceRefresh: bustCache, tier: 'full' })
        .then(function (data) {
          if (seq !== self.loadSeq) return
          live = true
          self.applyData(data)
          self.loading = false
          self.persistCache(cacheKey)
        })
        .catch(function (err) {
          if (seq === self.loadSeq) self.checkError = err && err.message ? err.message : 'no answer from the local agent'
        })

      return Promise.all([quick, full]).then(function () {
        if (seq !== self.loadSeq) return
        self.checkingRemote = false
        self.loading = false
      })
    },

    // Rows already updated leave the lists for good, so they do not come back
    // as outdated while the next check runs.
    foldUpdated() {
      this.brewFormulae = this.remainingBrewFormulae()
      this.brewCasks = this.remainingBrewCasks()
      this.pantryOutdated = this.remainingPantryOutdated()
      this.desktopOutdated = this.remainingDesktopOutdated()
      this.updated = {}
    },

    refresh(fullScan) {
      this.foldUpdated()
      this.loadUpdates(!!fullScan, true)
      this.toast(fullScan ? 'Running full system update scan...' : 'Refreshing...', 'info')
    },

    kindLabel(kind) {
      if (kind === 'macos') return 'macOS'
      if (kind === 'cltools') return 'Xcode CLT'
      if (kind === 'safari') return 'Safari'
      if (kind === 'firmware') return 'Firmware'
      return 'System'
    },

    kindBadgeClass(kind) {
      if (kind === 'macos') return 'badge-blue'
      if (kind === 'cltools') return 'badge-purple'
      if (kind === 'safari') return 'badge-green'
      return 'badge-orange'
    },

    openSystemSettings() {
      var self = this
      fetch('/api/open-software-update', { method: 'POST' })
        .then(function (r) { return r.json() })
        .then(function (r) {
          if (r && r.success) self.toast('Opened System Settings', 'success')
          else self.toast('Could not open System Settings', 'error')
        })
        .catch(function () { self.toast('Could not open System Settings', 'error') })
    },

    openAppStore() {
      var self = this
      fetch('/api/open-app-store-updates', { method: 'POST' })
        .then(function (r) { return r.json() })
        .then(function (r) {
          if (r && r.success) self.toast('Opened App Store Updates', 'success')
          else self.toast('Could not open App Store', 'error')
        })
        .catch(function () { self.toast('Could not open App Store', 'error') })
    },

    toggle(name) {
      this.selected = this.selected.indexOf(name) === -1
        ? this.selected.concat([name])
        : this.selected.filter(function (n) { return n !== name })
    },

    isOn(name) { return this.selected.includes(name) },
    isUpdating(name) { return this.updating[name] === true },
    isUpdated(name) { return !!this.updated[name] },

    allOn(names) {
      var keep = this.selected.filter(function (n) { return !names.includes(n) })
      var every = names.every(function (n) { return this.selected.includes(n) }.bind(this))
      this.selected = every ? keep : keep.concat(names)
    },

    toast(msg, type) {
      var notify = typeof window !== 'undefined' ? window.nativeNotify : null
      if (typeof notify === 'function')
        void notify(msg, { type: type || 'info', subtitle: 'Updates', route: '/app/updates' })
    },

    setJob(key, job) {
      var jobs = Object.assign({}, this.jobs)
      if (job) jobs[key] = job
      else delete jobs[key]
      this.jobs = jobs
      var updating = Object.assign({}, this.updating)
      if (job) updating[key] = true
      else delete updating[key]
      this.updating = updating
    },

    // What the row says while it updates: the tool's own last line.
    jobLine(key) {
      var job = this.jobs[key]
      if (!job || !job.id) return 'Starting\u2026'
      return job.state === 'queued' ? 'Waiting for another update' : (job.line || 'Updating\u2026')
    },

    cancelJob(key) {
      var self = this
      var job = this.jobs[key]
      if (!job || !job.id) return
      window.packageJobs.cancel(job.id).catch(function (err) {
        self.toast('Could not cancel: ' + (err && err.message ? err.message : 'no answer from the local agent'), 'error')
      })
    },

    // Show a job on its row until it is over, then say how it went.
    trackJob(key, name, start) {
      var self = this
      if (this.isUpdating(key)) return Promise.resolve(false)
      this.setJob(key, {})
      return start(function (job) { self.setJob(key, job) })
        .then(function (job) {
          self.setJob(key, null)
          if (job.state === 'cancelled') {
            self.toast(name + ' was not updated: cancelled', 'info')
            return false
          }
          if (job.state !== 'completed') throw new Error(job.error || 'the update did not finish')
          self.updated = Object.assign({}, self.updated, Object.fromEntries([[key, true]]))
          self.selected = self.selected.filter(function (k) { return k !== key })
          if (self.appFilter === 'outdated' && self.remainingDesktopOutdated().length === 0) self.appFilter = 'all'
          self.syncUpdatesBadge()
          self.persistCache()
          self.toast(name + ' updated' + (job.version && job.version !== 'latest' ? ' to ' + job.version : ''), 'success')
          return true
        })
        .catch(function (err) {
          self.setJob(key, null)
          self.toast(name + ' could not be updated: ' + (err && err.message ? err.message : 'no answer from the local agent'), 'error')
          return false
        })
    },

    // Updates carry on when this screen is left. Put them back on their rows.
    resumeJobs() {
      var self = this
      if (typeof window === 'undefined' || !window.packageJobs) return Promise.resolve()
      return window.packageJobs.active().then(function (jobs) {
        jobs.forEach(function (job) {
          var follow = function (progress) { return window.packageJobs.follow(job, progress) }
          if (job.key === 'brew:all') self.finishUpdateAll(follow)
          else self.trackJob(job.key.replace(/^formula:/, ''), job.key.replace(/^\w+:/, ''), follow)
        })
      }).catch(function () {})
    },

    doUpdate(name, type) {
      return this.trackJob(type === 'cask' ? 'cask:' + name : name, name, function (progress) {
        return window.packageJobs.run('brew-update', { name: name, type: type }, progress)
      })
    },

    async doUpdateSelected() {
      var items = this.selected.slice()
      if (items.length === 0 || this.updatingAll) return
      if (!await window.nativeConfirm({
        title: 'Update ' + items.length + (items.length === 1 ? ' package?' : ' packages?'),
        message: 'Each package is upgraded one at a time to its latest published version. You can leave this screen while they run.',
        confirmLabel: 'Update',
      })) return
      this.updatingAll = true
      try {
        var self = this
        await Promise.all(items.map(function (key) {
          var isCask = key.startsWith('cask:')
          return self.doUpdate(isCask ? key.slice(5) : key, isCask ? 'cask' : 'formula')
        }))
      } finally {
        this.updatingAll = false
      }
    },

    async doUpdateAll() {
      if (this.updatingAll) return
      if (!await window.nativeConfirm({
        title: 'Update all outdated Homebrew packages?',
        message: 'This can take several minutes. It carries on if you leave this screen, and Cancel stops it.',
        confirmLabel: 'Update All',
      })) return
      return this.finishUpdateAll(function (progress) { return window.packageJobs.run('brew-update-all', {}, progress) })
    },

    finishUpdateAll(start) {
      var self = this
      this.updatingAll = true
      this.setJob('brew:all', {})
      return start(function (job) { self.setJob('brew:all', job) })
        .then(function (job) {
          if (job.state === 'cancelled') self.toast('Stopped. Packages already updated stay updated.', 'info')
          else if (job.state === 'completed') self.toast('Homebrew packages updated', 'success')
          else throw new Error(job.error || 'the update did not finish')
        })
        .catch(function (err) {
          self.toast('Not everything was updated: ' + (err && err.message ? err.message : 'no answer from the local agent'), 'error')
        })
        .then(function () {
          self.setJob('brew:all', null)
          self.updatingAll = false
          // Some may have gone through either way, so ask again.
          self.foldUpdated()
          return self.loadUpdates(false, true)
        })
    },

    doPantryUpdate(name) {
      return this.trackJob('pantry:' + name, name, function (progress) {
        return window.packageJobs.run('pantry-update', { name: name }, progress)
      })
    },

    // On the cask's own key: the Homebrew table lists the same update.
    doAppUpdate(name, caskToken) {
      return this.trackJob('cask:' + caskToken, name, function (progress) {
        return window.packageJobs.run('app-update', { name: name, caskToken: caskToken }, progress)
      })
    },
  }
}
