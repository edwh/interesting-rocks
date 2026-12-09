import type { BuzzKind, HapticsPort } from '@rocks/core/ports'

interface HapticsPlugin {
  impact(o: { style: string }): Promise<void>
  notification(o: { type: string }): Promise<void>
  vibrate(o: { duration: number }): Promise<void>
}
let loading: Promise<{ p: HapticsPlugin }> | null = null
// One import, shared by every buzz: four buzzes in the same tick must not each start a dynamic import.
function load(): Promise<{ p: HapticsPlugin }> {
  loading ??= import('@capacitor/haptics').then((m) => ({ p: m.Haptics as unknown as HapticsPlugin }))
  return loading
}

/** The Capacitor enum values, written out so this file needs no enum import: ImpactStyle.Light, NotificationType.* */
const IMPACT_LIGHT = 'LIGHT'
const NOTIFY = { success: 'SUCCESS', warning: 'WARNING' } as const

/** Never throws (D-ARCH): a missing or failing vibrator is not the person's problem. */
export function createPhoneHaptics(): HapticsPort {
  let enabled = true
  return {
    buzz(kind: BuzzKind): void {
      if (!enabled) return
      void (async () => {
        try {
          const { p } = await load()
          if (kind === 'tap') await p.impact({ style: IMPACT_LIGHT })
          else if (kind === 'success') await p.notification({ type: NOTIFY.success })
          else if (kind === 'warning') await p.notification({ type: NOTIFY.warning })
          else await p.vibrate({ duration: 300 })
        } catch {
          // ignored on purpose
        }
      })()
    },
    setEnabled(on: boolean): void {
      enabled = on
    },
  }
}
