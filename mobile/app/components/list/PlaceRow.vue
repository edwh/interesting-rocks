<script setup lang="ts">
// A row of the list (ux.md S-07): mini pin, the name, the second line and the tag at the right (visited with a tick,
// wanted with a star, the distance, or the number of parts). The whole row is the target and is named for a screen
// reader with the place, its layer, its access in words and the visited date; colour tells nothing alone.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import type { RowView } from '~/lib/list/model'
import MiniPin from './MiniPin.vue'

defineProps<{ row: RowView }>()
const emit = defineEmits<{ open: [id: string] }>()
</script>

<template>
  <button
    type="button" class="row" :data-testid="`place-row-${row.id}`" :aria-label="row.accessibleName" @click="emit('open', row.id)"
  >
    <MiniPin :icon="row.icon" :colour="row.colour" :ink="row.ink" :square="row.own !== undefined" :faded="row.own?.faded ?? false" />
    <span class="text">
      <span class="name">{{ row.name }}</span>
      <span v-if="row.subtitle" class="sub">{{ row.subtitle }}</span>
    </span>
    <span v-if="row.tag" class="tag" :class="`tag-${row.tag.kind}`">
      <Icon v-if="row.tag.kind === 'visited'" name="check" :size="16" />
      <Icon v-else-if="row.tag.kind === 'wanted'" name="star" :size="16" />
      {{ row.tagText }}
    </span>
  </button>
</template>

<style scoped>
.row {
  display: flex; align-items: center; gap: var(--s-5); width: 100%; height: 3.5rem; padding: 0 var(--page-pad); box-sizing: border-box;
  border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: var(--ink); font: inherit; text-align: left;
}
.text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { color: var(--muted); font-size: var(--fs-small); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { flex: none; display: inline-flex; align-items: center; gap: var(--s-1); font-size: var(--fs-small); color: var(--muted); }
.tag-distance { font-family: var(--mono); font-size: var(--fs-mono); }
.tag-visited { color: var(--visited); }
.tag-wanted { color: var(--ink); }
</style>
