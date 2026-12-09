// For a screen that must show no advertisement while it is open (decisions.md I-21: the permission explanations). Call it
// in the component's setup: the slot is held away from mount to unmount. Without Pinia (a component test that has none)
// it does nothing.
import { getActivePinia } from 'pinia'
import { onBeforeUnmount, onMounted } from 'vue'
import { useAdHoldsStore } from '~/stores/ads'

export function useNoAdvert(): void {
  if (getActivePinia() === undefined) return
  const holds = useAdHoldsStore()
  let release: (() => void) | null = null
  onMounted(() => {
    release = holds.hold()
  })
  onBeforeUnmount(() => {
    release?.()
    release = null
  })
}
