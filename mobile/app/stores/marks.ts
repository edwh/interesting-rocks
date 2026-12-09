// Visited and want to visit (architecture.md 5.2, D-ARCH-17). Thin: the rules (optimistic write, revert, local days)
// are in lib/place/marks.ts; this holds the reactive copies the screens and the map read, and tells the person
// when a write was undone.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { Marks } from '~/lib/place/marks'
import type { MarkEntry, MarksUser } from '~/lib/place/marks'
import type { PlaceSnap } from '@rocks/core/ports'
import { useUiStore } from './ui'

export const useMarksStore = defineStore('marks', () => {
  const { clock, log } = useServices()
  const ui = useUiStore()

  const visited = shallowRef<ReadonlyMap<string, MarkEntry>>(new Map())
  const wanted = shallowRef<ReadonlyMap<string, MarkEntry>>(new Map())
  /** Counts every change, so the map can redraw its badges by watching one number. */
  const revision = ref(0)
  const ready = ref(false)

  const visitedIds = computed(() => new Set(visited.value.keys()))
  const wantedIds = computed(() => new Set(wanted.value.keys()))

  let marks: Marks | null = null

  function sync(): void {
    if (marks === null) return
    visited.value = new Map(marks.visited)
    wanted.value = new Map(marks.wanted)
    revision.value++
  }

  /** Gives the store the user database, once it is open (the boot sequence calls this, then `load`). */
  function bind(user: MarksUser): void {
    ready.value = false
    marks = new Marks({
      user,
      clock,
      onChange: sync,
      onFail: (error) => {
        log.warn('marks', 'a visited or want to visit change could not be saved', { error: String(error) })
        ui.toast(t('error.unknown'))
      },
    })
  }

  function need(): Marks {
    if (marks === null) throw new Error('marks: the user database is not attached yet')
    return marks
  }

  /** Reads both lists from the user database (the boot sequence's "marks" step). */
  async function load(): Promise<void> {
    await need().load()
    ready.value = true
  }

  /** `bind` and `load` in one, for a caller that has the user database in hand. */
  async function attach(user: MarksUser): Promise<void> {
    bind(user)
    await load()
  }

  const today = (): string => need().today()
  const markVisited = (snap: PlaceSnap, on?: string): Promise<boolean> => need().markVisited(snap, on)
  const clearVisited = (id: string): Promise<boolean> => need().clearVisited(id)
  const setWanted = (snap: PlaceSnap, on?: string): Promise<boolean> => need().setWanted(snap, on)
  const clearWanted = (id: string): Promise<boolean> => need().clearWanted(id)

  return {
    visited, wanted, revision, ready, visitedIds, wantedIds,
    bind, load, attach, today, markVisited, clearVisited, setWanted, clearWanted,
  }
})
