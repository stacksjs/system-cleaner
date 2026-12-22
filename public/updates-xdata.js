window.updatesXData = function (lazy = false) {
  return {
    loading: true,
    checkingRemote: false,
    hasPainted: false,
    desktopChecked: false,
    pantryChecked: true,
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
      return this.desktopOutdated.filter(function (a) { return !self.isUpdated('app:' + a.name) })
    },

    totalOutdated() {
      return this.remainingBrewFormulae().length
        + this.remainingBrewCasks().length
        + this.remainingPantryOutdated().length
        + this.remainingDesktopOutdated().length
        + this.systemUpdates.length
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

    applyData(data, options) {
      var opts = options || {}
      var hasDesktop = data.desktopChecked === true || (Array.isArray(data.desktopApps) && data.desktopApps.length > 0)
      var preserveDesktop = opts.preserveDesktop && !hasDesktop && this.desktopApps.length > 0
      var preservePantry = opts.preservePantry && data.pantryChecked === false && this.pantryChecked && this.pantryOutdated.length > 0

      this.brewFormulae = data.brewFormulae || []
      this.brewCasks = data.brewCasks || []
      if (!preservePantry) {
        this.pantryOutdated = data.pantryOutdated || []
        this.pantryChecked = data.pantryChecked !== false
      }
      this.pantryPackages = data.pantryPackages || []
      this.pantryTrackedCount = data.pantryTrackedCount != null
        ? data.pantryTrackedCount
        : (data.pantryPackages || []).length
      if (!preserveDesktop) {
        this.desktopApps = data.desktopApps || []
        this.desktopOutdated = data.desktopOutdated || []
        this.desktopChecked = hasDesktop
      }
      this.systemUpdates = data.systemUpdates || []
      this.clToolsInfo = data.clToolsInfo || { installed: false, version: null, installPath: null }
      this.macosVersion = data.macosVersion || null
      this.macosRelease = data.macosRelease || null
      this.updateScanCached = data.updateScanCached !== false
      this.updateScannedAt = data.updateScannedAt || null
      this.hasPainted = true
      this.syncUpdatesBadge()
    },

    persistCache(cacheKey) {
      try {
        var self = this
        localStorage.setItem(cacheKey, JSON.stringify({
          at: Date.now(),
          data: {
            brewFormulae: this.remainingBrewFormulae(),
            brewCasks: this.remainingBrewCasks(),
            pantryOutdated: this.remainingPantryOutdated(),
            pantryPackages: this.pantryPackages,
            pantryTrackedCount: this.pantryTrackedCount,
            pantryChecked: this.pantryChecked,
            desktopApps: this.desktopApps.map(function (app) {
              return self.isUpdated('app:' + app.name)
                ? Object.assign({}, app, { updateAvailable: false, version: app.latestVersion || app.version })
                : app
            }),
            desktopOutdated: this.remainingDesktopOutdated(),
            desktopChecked: this.desktopChecked,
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

    loadUpdates(fullScan, forceRefresh) {
      var self = this
      var seq = ++this.loadSeq
      var useFullScan = !!fullScan
      var bustCache = !!forceRefresh
      var cacheKey = 'sc-updates-v2-' + (useFullScan ? 'full' : 'quick')
      var liveDone = false

      if (!bustCache) {
        try {
          var raw = localStorage.getItem(cacheKey) || localStorage.getItem('sc-updates-v2-full') || localStorage.getItem('sc-updates-v2-quick')
          if (raw) {
            var cached = JSON.parse(raw)
            // Show any snapshot from the past hour immediately while refreshing in the background.
            if (cached && cached.data && Date.now() - cached.at < 60 * 60 * 1000) {
              self.applyData(cached.data)
              self.loading = false
            }
          }
        } catch (e) {}
      } else if (!this.hasPainted) {
        this.loading = true
      }

      this.fullScan = useFullScan
      this.checkingRemote = true

      // Immediately hydrate from what the sidebar badge / overview already loaded
      // so clicking through to Updates never blocks on a cold Pantry/App Store sweep.
      if (!bustCache) {
        fetch('/api/updates-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tier: 'quick', localOnly: true }),
        })
          .then(function (r) { return r.json() })
          .then(function (localData) {
            if (seq !== self.loadSeq || liveDone || !localData || !localData.success) return
            self.applyData(localData, { preserveDesktop: true, preservePantry: true })
            self.loading = false
          })
          .catch(function () {})
      }

      // Run quick + full in parallel; the server single-flights shared brew/pantry/softwareupdate calls.
      var quickReq = fetch('/api/updates-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullScan: useFullScan, forceRefresh: bustCache, tier: 'quick' }),
      })
        .then(function (r) { return r.json() })
        .then(function (data) {
          if (seq !== self.loadSeq || !data) return
          liveDone = true
          self.applyData(data, { preserveDesktop: true })
          self.loading = false
          self.persistCache(cacheKey)
        })
        .catch(function () {
          if (seq === self.loadSeq) self.loading = false
        })

      var fullReq = fetch('/api/updates-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullScan: useFullScan, forceRefresh: bustCache, tier: 'full' }),
      })
        .then(function (r) { return r && r.json ? r.json() : null })
        .then(function (fullData) {
          if (!fullData || seq !== self.loadSeq) return
          liveDone = true
          self.applyData(Object.assign({}, fullData, {
            brewFormulae: fullData.brewFormulae || self.brewFormulae,
            brewCasks: fullData.brewCasks || self.brewCasks,
            pantryOutdated: fullData.pantryOutdated || self.pantryOutdated,
          }))
          self.loading = false
          self.persistCache(cacheKey)
        })
        .catch(function () {
          if (seq === self.loadSeq) self.loading = false
        })

      Promise.all([quickReq, fullReq]).then(function () {
        if (seq === self.loadSeq) {
          self.checkingRemote = false
          self.loading = false
        }
      })
    },

    refresh(fullScan) {
      this.updated = {}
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

    setUpdating(key, value) {
      var next = Object.assign({}, this.updating)
      if (value) next[key] = true
      else delete next[key]
      this.updating = next
    },

    doUpdate(name, type) {
      var key = type === 'cask' ? 'cask:' + name : name
      if (this.isUpdating(key)) return Promise.resolve(false)
      this.setUpdating(key, true)
      var self = this
      return fetch('/api/brew-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, type: type }),
      })
        .then(function (r) { return r.json().catch(function () { return { success: false, error: 'HTTP ' + r.status } }) })
        .then(function (r) {
          self.setUpdating(key, false)
          if (r && r.success) {
            self.updated = Object.assign({}, self.updated, Object.fromEntries([[key, true]]))
            self.selected = self.selected.filter(function (k) { return k !== key })
            self.syncUpdatesBadge()
            self.persistCache('sc-updates-v2-quick')
            self.toast(name + ' updated to ' + (r.version || 'latest'), 'success')
            return true
          } else {
            self.toast('Failed: ' + ((r && r.error) || 'Unknown'), 'error')
            return false
          }
        })
        .catch(function (err) {
          self.setUpdating(key, false)
          self.toast('Failed: ' + (err && err.message ? err.message : 'network error'), 'error')
          return false
        })
    },

    async doUpdateSelected() {
      var items = this.selected.slice()
      if (items.length === 0 || this.updatingAll) return
      if (!await window.nativeConfirm({
        title: 'Update ' + items.length + (items.length === 1 ? ' package?' : ' packages?'),
        message: 'Each package is upgraded one at a time to its latest published version.',
        confirmLabel: 'Update',
      })) return
      this.updatingAll = true
      try {
        for (var i = 0; i < items.length; i++) {
          var key = items[i]
          var isCask = key.startsWith('cask:')
          var name = isCask ? key.slice(5) : key
          await this.doUpdate(name, isCask ? 'cask' : 'formula')
        }
      } finally {
        this.updatingAll = false
      }
    },

    async doUpdateAll() {
      if (this.updatingAll) return
      if (!await window.nativeConfirm({
        title: 'Update all outdated Homebrew packages?',
        message: 'This can take several minutes and cannot be interrupted cleanly.',
        confirmLabel: 'Update All',
      })) return
      this.updatingAll = true
      this.toast('Running brew upgrade...', 'info')
      var self = this
      fetch('/api/brew-update-all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(function (r) { return r.json().catch(function () { return { success: false, error: 'HTTP ' + r.status } }) })
        .then(function (r) {
          self.updatingAll = false
          if (r && r.success) { self.toast('All packages updated!', 'success'); self.refresh(false) }
          else self.toast('Update failed: ' + ((r && r.error) || 'Unknown'), 'error')
        })
        .catch(function (err) {
          self.updatingAll = false
          self.toast('Update failed: ' + (err && err.message ? err.message : 'network error'), 'error')
        })
    },

    doPantryUpdate(name) {
      var key = 'pantry:' + name
      if (this.isUpdating(key)) return
      this.setUpdating(key, true)
      var self = this
      fetch('/api/pantry-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name }),
      })
        .then(function (r) { return r.json().catch(function () { return { success: false, error: 'HTTP ' + r.status } }) })
        .then(function (r) {
          self.setUpdating(key, false)
          if (r && r.success) {
            self.updated = Object.assign({}, self.updated, Object.fromEntries([[key, true]]))
            if (self.appFilter === 'outdated' && self.remainingDesktopOutdated().length === 0)
              self.appFilter = 'all'
            self.syncUpdatesBadge()
            self.persistCache('sc-updates-v2-quick')
            self.toast(name + ' updated', 'success')
          } else {
            self.toast('Failed: ' + ((r && r.error) || 'Unknown'), 'error')
          }
        })
        .catch(function (err) {
          self.setUpdating(key, false)
          self.toast('Failed: ' + (err && err.message ? err.message : 'network error'), 'error')
        })
    },

    doAppUpdate(name, caskToken) {
      var key = 'app:' + name
      if (this.isUpdating(key)) return
      this.setUpdating(key, true)
      var self = this
      fetch('/api/app-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, caskToken: caskToken }),
      })
        .then(function (r) { return r.json().catch(function () { return { success: false, error: 'HTTP ' + r.status } }) })
        .then(function (r) {
          self.setUpdating(key, false)
          if (r && r.success) {
            self.updated = Object.assign({}, self.updated, Object.fromEntries([[key, true]]))
            if (self.appFilter === 'outdated' && self.remainingDesktopOutdated().length === 0)
              self.appFilter = 'all'
            self.syncUpdatesBadge()
            self.persistCache('sc-updates-v2-quick')
            self.toast(name + ' updated to ' + (r.version || 'latest'), 'success')
          } else {
            self.toast('Failed: ' + ((r && r.error) || 'Unknown'), 'error')
          }
        })
        .catch(function (err) {
          self.setUpdating(key, false)
          self.toast('Failed: ' + (err && err.message ? err.message : 'network error'), 'error')
        })
    },
  }
}
