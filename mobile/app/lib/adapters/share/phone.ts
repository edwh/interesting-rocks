import type { SharePort } from '@rocks/core/ports'

interface SharePlugin {
  canShare(): Promise<{ value: boolean }>
  share(o: { title?: string; text?: string; url?: string; files?: string[] }): Promise<unknown>
}
async function load(): Promise<{ p: SharePlugin }> {
  const m = await import('@capacitor/share')
  return { p: m.Share as unknown as SharePlugin }
}

export function isCancel(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return /cancel/i.test(msg)
}

export function createPhoneShare(): SharePort {
  return {
    async share(o): Promise<'shared' | 'cancelled' | 'unsupported'> {
      try {
        const { p } = await load()
        if (!(await p.canShare()).value) return 'unsupported'
        await p.share(o)
        return 'shared'
      } catch (e) {
        return isCancel(e) ? 'cancelled' : 'unsupported'
      }
    },
  }
}
