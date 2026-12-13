<script setup lang="ts">
// The row Photos of Log a visit (ux.md S-12, photos.md section 2 steps 1 and 5): "Take a photo" and "Choose from phone", then
// the photos added so far, each with its remove button and its one line about position, with the switch "Send where it was
// taken" when there is a position to send. At most four: a fifth tap says log.photo.max. Drawn from props; it never writes.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import type { LogPhotoView } from '~/lib/photos/logPhotos'

withDefaults(
  defineProps<{
    photos: LogPhotoView[]
    tooMany?: boolean
    busy?: boolean
    /** The visit flow's photos step has its own heading ("Add photos", decision I-70): this one is left out. */
    noHead?: boolean
  }>(),
  { tooMany: false, busy: false, noHead: false },
)
const emit = defineEmits<{ take: []; choose: []; remove: [id: string]; send: [id: string, on: boolean] }>()
</script>

<template>
  <section class="group" data-testid="log-row-photos">
    <h4 v-if="!noHead" class="sub">{{ t('log.photo.head') }}</h4>
    <p class="hint">{{ t('log.photo.hint') }}</p>
    <div class="btns">
      <button type="button" class="btn" data-testid="log-photo-take" :disabled="busy" @click="emit('take')">{{ t('log.photo.take') }}</button>
      <button type="button" class="btn" data-testid="log-photo-choose" :disabled="busy" @click="emit('choose')">{{ t('log.photo.choose') }}</button>
    </div>
    <p v-if="tooMany" class="warn" role="status" data-testid="log-photo-max">{{ t('log.photo.max') }}</p>
    <ul v-if="photos.length" class="thumbs">
      <li v-for="p in photos" :key="p.id" class="thumb" data-testid="log-photo" :data-id="p.id">
        <div class="pic">
          <img v-if="p.src" :src="p.src" alt="" />
          <button type="button" class="rm" data-testid="log-photo-remove" :aria-label="t('log.photo.remove')" @click="emit('remove', p.id)">
            <Icon name="close" :size="20" />
          </button>
        </div>
        <label v-if="p.hasPos" class="row">
          <input type="checkbox" :checked="p.send" data-testid="log-photo-send" @change="emit('send', p.id, ($event.target as HTMLInputElement).checked)" />
          <span>{{ t('photo.pos.switch') }}</span>
        </label>
        <p class="small" role="status" data-testid="log-photo-pos">{{ p.line }}</p>
      </li>
    </ul>
    <p v-if="photos.some((p) => p.hasPos)" class="small" data-testid="log-photo-why">{{ t('photo.pos.why') }}</p>
    <p v-if="photos.length" class="small" data-testid="log-photo-public">{{ t('log.photo.public_warn') }}</p>
  </section>
</template>

<style scoped>
.group { border: 0; margin: 0 0 var(--s-3); padding: 0; }
.sub { margin: var(--s-3) 0; padding: 0; font-size: var(--fs-body); color: var(--ink); font-weight: 600; }
.hint, .small { color: var(--muted); font-size: var(--fs-small); margin: var(--s-1) 0; }
.warn { color: var(--limited-text); font-size: var(--fs-small); margin: var(--s-1) 0; }
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); margin: var(--s-2) 0; }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.btn:disabled { opacity: 0.55; }
.thumbs { list-style: none; margin: var(--s-3) 0 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
.thumb { min-width: 0; }
.pic { position: relative; aspect-ratio: 4 / 3; border-radius: var(--r-ctl); overflow: hidden; background: var(--rule); }
.pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.rm {
  position: absolute; top: var(--s-1); right: var(--s-1); width: var(--target); height: var(--target); border: 0; border-radius: 50%;
  background: var(--panel); color: var(--ink); box-shadow: 0 0 0 1px var(--edge); display: grid; place-items: center; padding: 0;
}
.row { display: flex; align-items: center; gap: var(--s-2); min-height: var(--target); font-size: var(--fs-small); }
.row input { width: 22px; height: 22px; flex: none; }
</style>
