// My position (architecture.md 5.2): the permission, the latest fix, whether it is being watched, the heading and
// follow mode. Nothing here is saved. The rules are lib/position/controller.ts; this store mirrors its state.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { useServices } from '~/composables/useServices'
import { LocationController } from '~/lib/position/controller'
import type { LocationDeps, LocationState } from '~/lib/position/controller'

export const useLocationStore = defineStore('location', () => {
  const { position, heading, clock, log, beacon } = useServices()
  // The controller is plain (not reactive); its state is mirrored into one shallow ref.
  const controller = new LocationController({ position, heading, clock, log, beacon })
  const state = shallowRef<LocationState>(controller.state)
  controller.subscribe((s) => {
    state.value = s
  })

  const permission = computed(() => state.value.permission)
  const status = computed(() => state.value.status)
  const fix = computed(() => state.value.fix)
  const watching = computed(() => state.value.watching)
  const follow = computed(() => state.value.follow)
  const headingDeg = computed(() => state.value.headingDeg)
  const compassAccuracy = computed(() => state.value.compassAccuracy)
  const error = computed(() => state.value.error)
  /** True once any fix is known: distances and bearings can be shown. */
  const hasFix = computed(() => state.value.fix !== null)

  /** True once the start found location already allowed and began watching (decision I-26: the map screen reads it). */
  const watchedFromStart = ref(false)

  return {
    state, permission, status, fix, watching, follow, headingDeg, compassAccuracy, error, hasFix, watchedFromStart,
    /** An iPhone: the phone's question comes at once, with no explanation of ours before it (I-100). */
    asksPlainly: (): boolean => position.asksPlainly === true,
    refreshPermission: () => controller.refreshPermission(),
    /**
     * The start-up step: reads the permission (never prompts) and, when it was already given, starts watching, so the
     * first fix can bring the map to the person (I-26).
     */
    startIfAllowed: async (): Promise<void> => {
      if ((await controller.refreshPermission()) !== 'granted') return
      controller.start()
      watchedFromStart.value = true
    },
    request: () => controller.request(),
    start: () => controller.start(),
    stop: () => controller.stop(),
    setFollow: (on: boolean) => controller.setFollow(on),
    locateOnce: () => controller.locateOnce(),
    /** The map task gives the controller a way to name the nearest place for the emulator's `fix` beacon. */
    setNearest: (fn: LocationDeps['nearest']) => controller.setNearest(fn),
  }
})
