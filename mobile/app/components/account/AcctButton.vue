<script setup lang="ts">
// The one button shape of the account screens (ux.md S-14, S-15): a full-width control of at least 48 px. `primary` is the
// action of the screen, `quiet` a plain choice, `danger` the destructive one in the danger colour,
// `danger-quiet` the way to it: the danger colour for the words alone, because the next screen asks again.
withDefaults(defineProps<{ variant?: 'primary' | 'quiet' | 'danger' | 'danger-quiet'; disabled?: boolean; testid?: string }>(), { variant: 'quiet', disabled: false, testid: undefined })
const emit = defineEmits<{ press: [] }>()
</script>

<template>
  <button type="button" class="acct-btn" :class="`acct-btn-${variant}`" :disabled="disabled" :data-testid="testid" @click="emit('press')">
    <slot />
  </button>
</template>

<style scoped>
.acct-btn {
  display: block; width: 100%; box-sizing: border-box; min-height: var(--target); margin: var(--s-3) 0 0; padding: 0 var(--s-6);
  border-radius: var(--r-ctl); font: inherit; font-size: var(--fs-body); font-weight: 600; text-align: center;
}
.acct-btn-primary { border: 0; background: var(--sand); color: var(--on-sand); }
.acct-btn-quiet { border: 1px solid var(--edge); background: var(--panel); color: var(--ink); }
.acct-btn-danger { border: 0; background: var(--danger); color: var(--on-danger); }
.acct-btn-danger-quiet { border: 1px solid var(--edge); background: transparent; color: var(--danger); }
.acct-btn:disabled { opacity: .55; }
</style>
