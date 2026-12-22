window.selfUpdateXData = function () {
  let observer
  let timer
  let focus
  let visible = false
  let requestId = 0
  let pendingStatus = false
  let localError = false

  return {
    self: { stage: 'idle', currentVersion: '', latestVersion: null, percent: 0 },
    selfActionBusy: false,

    init() {
      const refresh = () => { void this.refreshSelfStatus() }
      focus = () => { if (visible) refresh() }
      window.addEventListener('focus', focus)
      observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting
        if (typeof clearTimeout === 'function') clearTimeout(timer)
        if (visible) {
          refresh()
          this.scheduleSelfPoll()
        }
      })
      observer.observe(this.$el)
    },

    stop() {
      requestId++
      visible = false
      observer?.disconnect()
      if (typeof clearTimeout === 'function') clearTimeout(timer)
      window.removeEventListener('focus', focus)
    },

    scheduleSelfPoll() {
      if (typeof clearTimeout === 'function') clearTimeout(timer)
      if (!visible || typeof setTimeout !== 'function') return
      const active = this.self.stage === 'checking'
        || this.self.stage === 'downloading'
        || this.self.stage === 'installing'
        || this.self.stage === 'restarting'
      const delay = active ? 750 : 30_000
      timer = setTimeout(() => {
        void this.refreshSelfStatus().finally(() => {
          this.scheduleSelfPoll()
        })
      }, delay)
    },

    async refreshSelfStatus() {
      if (this.selfActionBusy || pendingStatus || localError || document.hidden) return
      pendingStatus = true
      try {
        const status = await this.selfPost('status')
        if (status?.stage === 'idle' && visible) await this.checkSelfUpdate()
      }
      finally {
        pendingStatus = false
      }
    },

    async selfPost(endpoint) {
      const id = ++requestId
      try {
        const response = await fetch('/api/self-update/' + endpoint, {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(25_000),
        })
        const result = await response.json()
        if (!response.ok || result.success === false) throw new Error(result.error || 'Update request failed.')
        const prevStage = this.self.stage
        if (id === requestId) this.self = { ...this.self, ...result }
        if (id === requestId && prevStage === 'downloading' && result.stage === 'ready') {
          const notify = typeof window !== 'undefined' ? window.nativeNotify : null
          if (typeof notify === 'function') {
            void notify(
              'Click to open Software Update and restart SystemCleaner.',
              {
                title: ('SystemCleaner ' + (result.latestVersion || '')).trim() + ' is ready to install',
                subtitle: 'Software Update',
                type: 'success',
                route: 'settings:software-update',
              },
            )
          }
        }
        return id === requestId ? result : null
      }
      catch (error) {
        if (id === requestId && this.self.stage !== 'restarting') this.selfError(error)
        return null
      }
    },

    selfError(error) {
      localError = true
      this.self = { ...this.self, stage: 'error', error: error.message || 'Could not contact the updater.' }
    },

    async checkSelfUpdate() {
      if (this.selfActionBusy || this.self.stage === 'checking') return
      this.selfActionBusy = true
      localError = false
      this.self = { ...this.self, stage: 'checking', error: null }
      this.scheduleSelfPoll()
      try { await this.selfPost('check') }
      finally {
        this.selfActionBusy = false
        this.scheduleSelfPoll()
      }
    },

    async downloadSelfUpdate() {
      if (this.selfActionBusy || this.self.stage !== 'available') return
      this.selfActionBusy = true
      localError = false
      this.self = { ...this.self, stage: 'downloading', percent: 0, bytesDownloaded: 0, error: null }
      this.scheduleSelfPoll()
      try { await this.selfPost('download') }
      finally {
        this.selfActionBusy = false
        this.scheduleSelfPoll()
      }
    },

    async installSelfUpdate() {
      if (this.selfActionBusy || this.self.stage !== 'ready') return
      this.selfActionBusy = true
      requestId++
      try {
        const confirmed = await window.nativeConfirm({
          title: 'Install SystemCleaner ' + this.self.latestVersion + '?',
          message: 'SystemCleaner will briefly close and reopen on the new version.',
          confirmLabel: 'Install and Restart',
        })
        if (!confirmed) return
        this.self = { ...this.self, stage: 'installing', error: null }
        this.scheduleSelfPoll()
        await this.selfPost('install')
      }
      catch (error) {
        this.selfError(error)
      }
      finally {
        this.selfActionBusy = false
        this.scheduleSelfPoll()
      }
    },

    selfInstalling() {
      return this.self.stage === 'installing' || this.self.stage === 'restarting'
    },

    selfHeadline() {
      return this.self.latestVersion ? 'SystemCleaner ' + this.self.latestVersion : 'SystemCleaner'
    },

    selfDetailLine() {
      switch (this.self.stage) {
        case 'unsupported': return this.self.unsupportedReason || 'Updates are unavailable for this copy.'
        case 'checking': return 'Checking for updates…'
        case 'up-to-date': return 'SystemCleaner is up to date.'
        case 'available': return 'A software update is available.'
        case 'downloading': return 'Downloading update…'
        case 'ready': return 'Ready to install. SystemCleaner will reopen after the update.'
        case 'installing': return 'Verifying and installing the update…'
        case 'restarting': return 'Update installed. Reopening SystemCleaner…'
        case 'error': return ''
        default: return this.self.currentVersion ? 'Check for a newer version.' : 'Reading update status…'
      }
    },

    selfProgressLabel() {
      const { bytesDownloaded, bytesTotal, percent } = this.self
      if (!bytesTotal) return ''
      return (bytesDownloaded / 1e6).toFixed(1) + ' of ' + (bytesTotal / 1e6).toFixed(1) + ' MB · ' + Math.round(percent) + '%'
    },

    selfCheckedLabel() {
      const when = new Date(this.self.checkedAt || '')
      return Number.isNaN(when.getTime()) ? '' : 'Last checked ' + when.toLocaleString()
    },
  }
}
