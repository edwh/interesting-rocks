// Layers, toasts and the one dialog (architecture.md 5.2, 7.2; ux.md S-24). Thin: the stack rules are core's
// LayerStack; this store mirrors it so components can react, and holds the promises of dialogs.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { LAYER, LAYER_KIND, LayerStack } from '@rocks/core/nav'
import type { LayerEntry } from '@rocks/core/nav'
import { t } from '@rocks/core/text'

export type DialogAnswer = 'confirm' | 'cancel' | 'third'

export interface DialogSpec {
  title: string
  body?: string
  confirmLabel: string
  cancelLabel: string
  thirdLabel?: string
  /** The confirm button is the destructive one and is drawn in the danger colour. */
  destructive?: boolean
}

export interface Toast {
  id: number
  text: string
  actionLabel?: string
  onAction?: () => void
}

/** What the guard of a layer asks when Back is pressed with something unsent. */
export interface GuardSpec {
  dialog: DialogSpec
  /** Called with the answer; the layer closes unless the answer is cancel. */
  onAnswer?: (a: DialogAnswer) => void
}

export interface OpenOptions {
  key?: string
  /** Passed to the layer's component as props. */
  props?: Record<string, unknown>
  guard?: () => 'ok' | 'confirm'
  guardSpec?: GuardSpec
}

export interface LayerView {
  kind: string
  key?: string
  props: Record<string, unknown>
}

type Entry = LayerEntry & { props: Record<string, unknown>; guardSpec?: GuardSpec }

/** The "keep this report for later" question of ux.md S-12, as a ready-made guard spec. */
export function discardGuard(onAnswer?: (a: DialogAnswer) => void): GuardSpec {
  return {
    dialog: {
      title: t('log.discard_title'),
      body: t('log.discard_body'),
      confirmLabel: t('log.discard_keep'),
      thirdLabel: t('log.discard_drop'),
      cancelLabel: t('log.discard_back'),
    },
    onAnswer,
  }
}

export const useUiStore = defineStore('ui', () => {
  const stack = new LayerStack()
  const layers = shallowRef<LayerView[]>([])
  const dialog = shallowRef<DialogSpec | null>(null)
  let dialogResolve: ((a: DialogAnswer) => void) | null = null
  const toasts = ref<Toast[]>([])
  let toastSeq = 0
  /** Pixels the bottom controls or the open sheet's footer occupy; the snackbar sits above them (ux.md 1.3). */
  const bottomClear = ref(0)
  const routeDepth = ref(0)

  function entries(): Entry[] {
    const out: Entry[] = []
    for (let e = stack.pop(); e !== undefined; e = stack.pop()) out.unshift(e as Entry)
    for (const e of out) stack.push(e)
    return out
  }

  function refresh(): void {
    const list = entries()
    layers.value = list.map((e) => ({ kind: e.kind, key: e.key, props: e.props }))
    // A dialog layer that is gone (closed, or pushed off the bottom) cancels its question.
    if (dialogResolve !== null && !list.some((e) => e.kind === LAYER.DIALOG)) settle('cancel')
  }

  function settle(a: DialogAnswer): void {
    const r = dialogResolve
    dialogResolve = null
    dialog.value = null
    r?.(a)
  }

  function rebuild(list: Entry[]): void {
    stack.closeAll()
    for (const e of list) stack.push(e)
  }

  /** Opens a layer. A sheet replaces any other sheet (only one is open at a time, ux.md D-UX-11). */
  function openLayer(kind: string, o: OpenOptions = {}): void {
    if (LAYER_KIND[kind as keyof typeof LAYER_KIND] === 'sheet') {
      rebuild(entries().filter((e) => LAYER_KIND[e.kind as keyof typeof LAYER_KIND] !== 'sheet' || (e.kind === kind && e.key === o.key)))
    }
    const e: Entry = { kind, key: o.key, guard: o.guard, props: o.props ?? {}, guardSpec: o.guardSpec }
    stack.push(e)
    refresh()
  }

  /** Closes the top layer; a dialog on top answers cancel. Returns the kind closed. */
  function closeTop(): string | undefined {
    const e = stack.pop()
    refresh()
    return e?.kind
  }

  /** Closes the named layer wherever it is in the stack (a close button, or a screen finishing). */
  function closeLayer(kind: string, key?: string): void {
    rebuild(entries().filter((e) => !(e.kind === kind && (key === undefined || e.key === key))))
    refresh()
  }

  function closeAll(): void {
    stack.closeAll()
    refresh()
  }

  const depth = computed(() => layers.value.length)
  const top = computed(() => layers.value[layers.value.length - 1])
  /** A sheet or a full-height layer is open: the map behind is inert for readers. */
  const modalOpen = computed(() =>
    layers.value.some((l) => ['sheet', 'full'].includes(LAYER_KIND[l.kind as keyof typeof LAYER_KIND] ?? '')),
  )

  function has(kind: string, key?: string): boolean {
    return layers.value.some((l) => l.kind === kind && (key === undefined || l.key === key))
  }

  function topGuarded(): boolean {
    return stack.topGuarded()
  }

  /** Asks one question and waits. Back cancels it. A second question cancels the first. */
  function confirm(spec: DialogSpec): Promise<DialogAnswer> {
    if (dialogResolve !== null) settle('cancel')
    return new Promise<DialogAnswer>((resolve) => {
      dialogResolve = resolve
      dialog.value = spec
      stack.push({ kind: LAYER.DIALOG })
      refresh()
    })
  }

  /** The dialog's own buttons call this. */
  function answerDialog(a: DialogAnswer): void {
    if (dialogResolve === null) return
    settle(a)
    closeLayer(LAYER.DIALOG)
  }

  /** Back was pressed on a guarded layer: ask, and close the layer unless the answer is cancel. */
  async function askGuard(): Promise<void> {
    const e = entries()[entries().length - 1]
    const spec = e?.guardSpec
    if (e === undefined || spec === undefined) {
      closeTop()
      return
    }
    const a = await confirm(spec.dialog)
    spec.onAnswer?.(a)
    if (a !== 'cancel') closeLayer(e.kind, e.key)
  }

  /** A snackbar, queued behind any showing. Returns its id. */
  function toast(text: string, action?: { label: string; run: () => void }): number {
    const id = ++toastSeq
    toasts.value = [...toasts.value, { id, text, actionLabel: action?.label, onAction: action?.run }]
    return id
  }
  function dismissToast(id: number): void {
    toasts.value = toasts.value.filter((x) => x.id !== id)
  }
  const currentToast = computed(() => toasts.value[0])

  function setBottomClear(px: number): void {
    bottomClear.value = Math.max(0, Math.round(px))
  }
  function setRouteDepth(n: number): void {
    routeDepth.value = Math.max(0, n)
  }

  return {
    layers, dialog, toasts, bottomClear, routeDepth, depth, top, modalOpen, currentToast,
    openLayer, closeTop, closeLayer, closeAll, has, topGuarded, confirm, answerDialog, askGuard,
    toast, dismissToast, setBottomClear, setRouteDepth,
  }
})
