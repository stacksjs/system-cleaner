import { clipboard } from '@stacksjs/desktop/browser'
import type { ControlResult, DnsPreset, ManagedConnection } from '../../app/Support/Vpn/control'
import type { TunnelInterface, VpnStatus } from '../../app/Support/Vpn/status'
import { sendNativeNotice } from './cleanup-notifications'
import { hapticNotification, hapticSelection } from './native-bridge'

function vpnNotify(title: string, body: string, type: 'success' | 'error' | 'info' = 'info'): void {
  if (type === 'success') hapticNotification('success')
  else if (type === 'error') hapticNotification('error')
  else hapticSelection()
  const win = typeof window !== 'undefined' ? window as unknown as { nativeNotify?: (msg: string, opts?: Record<string, unknown>) => Promise<unknown> } : null
  if (typeof win?.nativeNotify === 'function') {
    void win.nativeNotify(body, { title, subtitle: 'VPN', type, route: '/app/vpn' })
    return
  }
  void sendNativeNotice(title, body, 'VPN', { sound: type === 'error' ? 'Basso' : undefined, route: '/app/vpn' })
}

type Operation = 'connect' | 'disconnect' | 'install'
type Reading = VpnStatus & {
  connection: ManagedConnection | null
  externalTunnel: TunnelInterface | null
  uptimeSeconds: number | null
  logTail: string[]
  dnsPresets: Array<{ id: DnsPreset, label: string }>
  latestRelease: string
  operation: Operation | null
  needsRestore: boolean
  restriction: string | null
  companionApp?: { installed: boolean, appPath: string | null, url: string }
}
type Routing = 'mesh' | 'exit'

const PROFILE = 'systemcleaner-vpn-profile'

function savedProfile(): {
  coordinator: string
  routing: Routing
  exitKey: string
  dns: DnsPreset
  killSwitch: boolean
  allowLan: boolean
} {
  try {
    const profile = JSON.parse(localStorage.getItem(PROFILE) || '{}')
    const dns: DnsPreset = profile.dns === 'google' || profile.dns === 'quad9' ? profile.dns : 'cloudflare'
    return {
      coordinator: typeof profile.coordinator === 'string' ? profile.coordinator : '',
      routing: profile.routing === 'exit' ? 'exit' : 'mesh',
      exitKey: typeof profile.exitKey === 'string' ? profile.exitKey : '',
      dns,
      killSwitch: profile.killSwitch === true,
      allowLan: profile.allowLan !== false,
    }
  }
  catch {
    return { coordinator: '', routing: 'mesh', exitKey: '', dns: 'cloudflare', killSwitch: false, allowLan: true }
  }
}

async function request<T>(action: string, body: object, timeout: number): Promise<T & ControlResult> {
  const response = await fetch(`/api/vpn-${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const result = await response.json()
  if (!result?.success)
    throw new Error(result?.error || 'The VPN service did not respond.')
  return result
}

function vpnXData() {
  const profile = savedProfile()
  let poll: number | undefined
  let disposed = false
  let refreshRequest = 0
  let onFocus: (() => void) | undefined
  let onVisibility: (() => void) | undefined

  return {
    reading: null as Reading | null,
    coordinator: profile.coordinator,
    routing: profile.routing,
    exitKey: profile.exitKey,
    dns: profile.dns,
    killSwitch: profile.killSwitch,
    allowLan: profile.allowLan,
    authKey: '',
    showKey: false,
    working: null as Operation | null,
    generatingKey: false,
    copiedKey: false,
    refreshing: false,
    statusError: '',
    notice: '',
    failed: false,

    schedulePoll() {
      window.clearTimeout(poll)
      if (disposed) return
      const active = Boolean(this.working || this.reading?.operation || this.reading?.connected)
      const delay = active ? 2500 : 12_000
      poll = window.setTimeout(() => {
        if (!document.hidden && !this.working)
          void this.refresh().finally(() => this.schedulePoll())
        else
          this.schedulePoll()
      }, delay)
    },

    init() {
      disposed = false
      onFocus = () => {
        if (!document.hidden && !this.working) {
          void this.refresh().finally(() => this.schedulePoll())
        }
      }
      onVisibility = () => {
        if (!document.hidden && !this.working) {
          void this.refresh().finally(() => this.schedulePoll())
        }
      }
      window.addEventListener('focus', onFocus)
      document.addEventListener('visibilitychange', onVisibility)
      void this.refresh().finally(() => this.schedulePoll())
    },

    stop() {
      disposed = true
      window.clearTimeout(poll)
      if (onFocus)
        window.removeEventListener('focus', onFocus)
      if (onVisibility)
        document.removeEventListener('visibilitychange', onVisibility)
      refreshRequest++
    },

    async refresh(force = false) {
      if (this.refreshing && !force)
        return
      const sequence = ++refreshRequest
      this.refreshing = true
      try {
        const reading = await request<Reading>('status', { refresh: force }, 26_000)
        if (sequence === refreshRequest) {
          this.reading = reading
          this.statusError = ''
        }
      }
      catch {
        if (sequence === refreshRequest)
          this.statusError = this.reading ? 'Status is temporarily unavailable. Showing the last reading.' : 'Could not reach the VPN service. Try refreshing.'
      }
      finally {
        if (sequence === refreshRequest)
          this.refreshing = false
      }
    },

    operation() {
      return this.working || this.reading?.operation
    },

    available() {
      return Boolean(this.reading?.supported && !this.reading?.restriction)
    },

    title() {
      const operation = this.operation()
      if (operation === 'install') return 'Installing VPN core'
      if (operation === 'connect') return 'Connecting'
      if (operation === 'disconnect') return 'Disconnecting'
      if (!this.reading) return this.statusError ? 'Status unavailable' : 'Checking status'
      if (!this.available()) return 'VPN unavailable'
      if (this.reading.connected) return 'Connected'
      if (this.reading.connection) return 'Tunnel not ready'
      if (this.reading.needsRestore) return 'Network restore needed'
      if (this.reading.core.updateRequired) return 'Update required'
      return this.reading.core.healthy ? 'Disconnected' : 'Setup required'
    },

    summary() {
      const operation = this.operation()
      if (operation === 'install') return 'Downloading and checking the VPN core.'
      if (operation === 'connect' || operation === 'disconnect') return 'Approve the administrator prompt if macOS asks.'
      if (!this.reading) return 'Private encrypted VPN'
      if (this.reading.restriction) return this.reading.restriction
      if (!this.reading.supported) return 'VPN control is available on macOS.'
      if (this.reading.connected) {
        if (this.reading.connection?.mode === 'exit') {
          return this.reading.connection.killSwitch
            ? 'Internet traffic and DNS use your exit node with Kill Switch active.'
            : 'Internet traffic and DNS use your network’s exit node.'
        }
        return 'Private network traffic uses the tunnel.'
      }
      if (this.reading.connection) return 'The VPN process is running, but the tunnel interface is unavailable.'
      if (this.reading.needsRestore) return 'Restore the network settings from the previous exit-node session.'
      if (this.reading.core.updateRequired) return `Update the VPN core to ${this.reading.latestRelease || 'the latest release'} for faster reconnects and reliable exit-node routing.`
      if (!this.reading.core.healthy) return 'Install the VPN core to join your private network.'
      return 'Connect to your private VPN coordinator.'
    },

    tone() {
      if (this.operation()) return 'working'
      return this.reading?.connected ? 'connected' : 'idle'
    },

    coreSummary() {
      if (!this.reading) return 'Checking…'
      if (!this.reading.core.available) return 'Not installed'
      if (this.reading.core.updateRequired) return `${this.reading.core.version || 'Outdated'} (update available)`
      return this.reading.core.healthy ? this.reading.core.version || 'Ready' : 'Self-test failed'
    },

    setupLabel() {
      if (this.operation() === 'install') return 'Installing…'
      if (this.reading?.core.updateRequired) return `Update to ${this.reading.latestRelease || 'latest'}`
      return this.reading?.core.available ? 'Repair VPN core' : 'Install VPN core'
    },

    openCompanionVpn() {
      void fetch('/api/protection-open-app', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: 'vpn' }),
      }).catch(() => {})
    },

    formatUptime(seconds: number | null | undefined) {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0)
        return ''
      if (seconds < 60) return `${seconds}s`
      const mins = Math.floor(seconds / 60)
      if (mins < 60) return `${mins}m ${seconds % 60}s`
      const hrs = Math.floor(mins / 60)
      return `${hrs}h ${mins % 60}m`
    },

    dnsLabel(id: DnsPreset | null | undefined) {
      if (!id) return ''
      const found = (this.reading?.dnsPresets || []).find(p => p.id === id)
      return found ? found.label : id
    },

    async copyPublicKey() {
      const key = this.reading?.identity?.publicKey
      if (!key) return
      try {
        await clipboard.writeText(key)
        hapticSelection()
        this.copiedKey = true
        window.setTimeout(() => { this.copiedKey = false }, 2000)
      }
      catch {
        this.failed = true
        this.notice = 'Could not copy the public key to the clipboard.'
      }
    },

    async generateKey() {
      if (!this.available() || this.generatingKey || this.operation())
        return
      this.generatingKey = true
      this.failed = false
      this.notice = ''
      try {
        await request('keygen', {}, 15_000)
        await this.refresh(true)
        this.notice = 'Device identity created. Share your public key with your network administrator.'
        vpnNotify('VPN Identity Created', this.notice, 'success')
      }
      catch (error) {
        this.failed = true
        this.notice = error instanceof Error ? error.message : 'Could not generate a VPN identity.'
        vpnNotify('VPN Identity Failed', this.notice, 'error')
      }
      finally {
        this.generatingKey = false
      }
    },

    async act(action: Operation) {
      if (!this.available() || this.operation())
        return
      const coordinator = this.coordinator.trim()
      if (action === 'connect' && (!this.reading?.core.healthy || !coordinator))
        return

      this.failed = false
      this.notice = ''
      this.working = action
      try {
        const useExit = this.routing === 'exit' ? (this.exitKey.trim() || 'auto') : ''
        await request(action, action === 'connect' ? {
          coordinatorUrl: coordinator,
          authKey: this.authKey.trim(),
          useExit,
          ...(this.routing === 'exit' ? {
            dns: this.dns,
            killSwitch: this.killSwitch,
            allowLan: this.killSwitch && this.allowLan,
          } : {}),
        } : {}, 175_000)
        if (action === 'connect') {
          this.authKey = ''
          this.showKey = false
          try {
            localStorage.setItem(PROFILE, JSON.stringify({
              coordinator,
              routing: this.routing,
              exitKey: this.exitKey.trim(),
              dns: this.dns,
              killSwitch: this.killSwitch,
              allowLan: this.allowLan,
            }))
          }
          catch {
            // The connection can still be used when storage is unavailable.
          }
          vpnNotify('VPN Connected', this.routing === 'exit' ? 'Traffic is routing through your exit node.' : 'Connected to your private network.', 'success')
        }
        else if (action === 'disconnect') {
          vpnNotify('VPN Disconnected', 'Private tunnel closed.', 'info')
        }
        else if (action === 'install') {
          vpnNotify('VPN Ready', 'VPN core installed and verified.', 'success')
        }
      }
      catch (error) {
        const message = error instanceof Error ? error.message : 'The VPN operation failed.'
        this.failed = message !== 'Cancelled'
        this.notice = this.failed ? message : 'Authorization cancelled.'
        if (this.failed)
          vpnNotify('VPN Error', message, 'error')
      }
      finally {
        await this.refresh(true)
        this.working = null
      }
    },
  }
}

export function registerVpnState(): void {
  Object.assign(window, { vpnXData })
}
