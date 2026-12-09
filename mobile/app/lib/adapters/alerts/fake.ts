import type { AlertsPlugin, AlertsPort } from '@rocks/core/ports'

/**
 * Milestone 1's fake: the same shape as the real (unavailable) port, plus a record of the calls made. Milestone 2
 * extends it with scripted statuses, "outbox drained" and "tap on a place" events.
 */
export class FakeAlerts {
  readonly available = false
  readonly calls: string[] = []
  private failing = false

  setFailing(on: boolean): void {
    this.failing = on
  }
  private call(name: string): Promise<never> {
    this.calls.push(name)
    return Promise.reject(new Error(this.failing ? 'FakeAlerts: failure switch is on' : 'alerts_unavailable'))
  }

  getCapabilities = () => this.call('getCapabilities')
  checkPermissions = () => this.call('checkPermissions')
  requestPermissions = () => this.call('requestPermissions')
  openSettings = () => this.call('openSettings')
  configure = () => this.call('configure')
  setDataFiles = () => this.call('setDataFiles')
  setMarks = () => this.call('setMarks')
  start = () => this.call('start')
  stop = () => this.call('stop')
  getStatus = () => this.call('getStatus')
  drainOutbox = () => this.call('drainOutbox')
  ackOutbox = () => this.call('ackOutbox')
  takeTaps = () => this.call('takeTaps')
  ackTap = () => this.call('ackTap')
  loadEngineState = () => this.call('loadEngineState')
  applyStateOps = () => this.call('applyStateOps')
  clearHistory = () => this.call('clearHistory')
  getDiagnostics = () => this.call('getDiagnostics')
  buzz = () => this.call('buzz')
  addListener = (async () => ({ remove: async () => undefined })) as unknown as AlertsPlugin['addListener']
  removeAllListeners = async () => undefined
}

export type FakeAlertsPort = FakeAlerts & AlertsPort
