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

  /** Gives the store the user database (boot calls this once it is open) and reads both lists. */
  async function attach(user: MarksUser): Promise<void> {
    marks = new Marks({
      user,
      clock,
      onChange: sync,
      onFail: (error) => {
        log.warn('marks', 'a visited or want to visit change could not be saved', { error: String(error) })
        ui.toast(t('error.unknown'))
      },
    })
    await marks.load()
    ready.value = true
  }

  function need(): Marks {
    if (marks === null) throw new Error('marks: the user database is not attached yet')
    return marks
  }

  const today = (): string => need().today()
  const markVisited = (snap: PlaceSnap, on?: string): Promise<boolean> => need().markVisited(snap, on)
  const clearVisited = (id: string): Promise<boolean> => need().clearVisited(id)
  const setWanted = (snap: PlaceSnap, on?: string): Promise<boolean> => need().setWanted(snap, on)
  const clearWanted = (id: string): Promise<boolean> => need().clearWanted(id)

  return {
    visited, wanted, revision, ready, visitedIds, wantedIds,
    attach, today, markVisited, clearVisited, setWanted, clearWanted,
  }
})
