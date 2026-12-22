window.dashboardXData = function () {
  var pollTimer = null
  var visHandler = null
  return {
    stats: null,
    statsLoading: true,
    statsError: false,
    refreshing: false,
    pendingUpdates: null,
    powerNotice: '',

    init() {
      var self = this
      this.refreshAll(false)

      pollTimer = setInterval(function () {
        if (!document.hidden) self.refreshStats(false)
      }, 5000)

      visHandler = function () {
        if (!document.hidden) self.refreshStats(false)
      }
      document.addEventListener('visibilitychange', visHandler)
    },

    stop() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      if (visHandler) { document.removeEventListener('visibilitychange', visHandler); visHandler = null }
    },

    refreshStats(manual) {
      var self = this
      if (manual) this.refreshing = true
      return fetch('/api/dashboard-stats', { method: 'POST', cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json()
        })
        .then(function (d) {
          if (d && d.success) {
            self.stats = d
            self.statsError = false
            window.dispatchEvent(new CustomEvent('systemcleaner:dashboard-stats', { detail: d }))
          }
          else {
            self.statsError = !self.stats
          }
          self.statsLoading = false
          self.refreshing = false
        })
        .catch(function () {
          self.statsError = !self.stats
          self.statsLoading = false
          self.refreshing = false
        })
    },

    refreshAll(manual) {
      var self = this
      this.refreshStats(manual)

      fetch('/api/updates-summary', { method: 'POST', cache: 'no-store' })
        .then(function (r) { return r.json() })
        .then(function (d) { self.pendingUpdates = d && d.success ? d.total : 0 })
        .catch(function () { self.pendingUpdates = 0 })

      var powerReader = window.getMacPowerNotice
      if (typeof powerReader === 'function') {
        Promise.resolve(powerReader()).then(function (note) {
          self.powerNotice = note || ''
        }).catch(function () {})
      }
    },

    async copySystemSpecs() {
      if (!this.stats) return
      var s = this.stats
      var lines = [
        'SystemCleaner — System Specs',
        'Host: ' + (s.hostname || 'This Mac'),
        'macOS: ' + (s.macosVersion || 'Unknown'),
        'Chip: ' + (s.cpuModel || s.cpuLabel || 'Unknown') + (s.cpuCores ? ' (' + s.cpuCores + ' cores)' : ''),
        'Memory: ' + (s.usedMemGB || '?') + ' / ' + (s.totalMemGB || '?') + ' GB (' + (s.memPercent != null ? s.memPercent : '?') + '%)',
        'Disk: ' + (s.diskUsed || '?') + ' / ' + (s.diskTotal || '?') + ' (' + (s.diskAvail || '?') + ' free, ' + (s.diskPercent != null ? s.diskPercent : '?') + '% used)',
        'Uptime: ' + (s.uptimeStr || 'Unknown'),
        'Health Score: ' + this.healthScore() + '/100 (' + this.healthLabel() + ')',
      ]
      if (this.powerNotice) lines.push('Power / Thermal: ' + this.powerNotice)
      var copyFn = window.nativeCopy
      var notifyFn = window.nativeNotify
      var ok = typeof copyFn === 'function' ? await copyFn(lines.join('\n')) : false
      if (ok && typeof notifyFn === 'function') {
        void notifyFn('System specs copied to clipboard.', {
          type: 'info',
          subtitle: 'System Monitor',
          sound: 'silent',
        })
      }
    },

    // Methods, not 'get' accessors. The stx runtime does not preserve
    // getters when it wires an x-data object into its reactive scope, so the
    // ring rendered the fallback 75 forever instead of the scored value.
    healthScore() { return this.stats ? this.stats.healthScore : null },
    healthScoreText() { return this.stats ? String(this.stats.healthScore) : this.statsError ? '-' : '…' },
    healthLabel() {
      if (!this.stats) return this.statsError ? 'Unavailable' : 'Loading'
      var s = this.stats.healthScore
      return s >= 90 ? 'Excellent' : s >= 75 ? 'Good' : s >= 60 ? 'Fair' : s >= 40 ? 'Poor' : 'Critical'
    },
    healthColor() {
      if (!this.stats) return 'var(--tertiary)'
      var s = this.stats.healthScore
      return s >= 60 ? (s >= 75 ? 'var(--green)' : 'var(--orange)') : 'var(--red)'
    },
    healthDashoffset() {
      var s = this.stats ? this.stats.healthScore : 0
      return String(2 * Math.PI * 40 * (1 - s / 100))
    },

    // Memory colour is derived here rather than baked into the HTML: the
    // packaged app serves prerendered pages, so a server-rendered colour would
    // describe the build machine's memory forever.
    //
    // These helpers return a `var(--token)`, not a hex, so the dashboard
    // follows the colour mode. That constrains where the value may land: a
    // custom property resolves in a CSS declaration but NOT in an SVG
    // presentation attribute, so every consumer must bind through `:style`
    // and never through `:stroke` / `:fill`.
    memColor() {
      var p = this.stats ? this.stats.memPercent : 0
      return p > 80 ? 'var(--red)' : p > 60 ? 'var(--orange)' : 'var(--green)'
    },
    memDotStyle() { return 'background: ' + this.memColor() },
    memFillStyle() {
      var p = this.stats ? this.stats.memPercent : 0
      return 'width: ' + p + '%; background: ' + this.memColor() + ';'
    },

    diskDotColor(pct) {
      if (pct > 90) return 'var(--red)'
      if (pct > 75) return 'var(--orange)'
      return 'var(--green)'
    },
    startupDotColor(count) {
      if (count > 30) return 'var(--red)'
      if (count > 15) return 'var(--orange)'
      return 'var(--green)'
    },
    cpuTextClass(cpu) {
      if (cpu > 50) return 'text-apple-red'
      if (cpu > 20) return 'text-apple-orange'
      return ''
    },
    cpuBarClass(cpu) {
      if (cpu > 50) return 'bg-apple-red'
      if (cpu > 20) return 'bg-apple-orange'
      return 'bg-apple-green'
    },
    cpuBarStyle(cpu) {
      return 'width: ' + Math.min(100, cpu) + '%;'
    },
    healthScoreStyle() {
      return 'color: ' + this.healthColor()
    },
    diskDotStyle(pct) {
      return 'background: ' + this.diskDotColor(pct)
    },
    startupDotStyle(count) {
      return 'background: ' + this.startupDotColor(count)
    },
    diskProgressStyle(pct) {
      return 'width: ' + pct + '%; background: ' + this.diskDotColor(pct) + ';'
    },
  }
}
