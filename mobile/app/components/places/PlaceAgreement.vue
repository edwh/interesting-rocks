<script setup lang="ts">
// The agreement for places (ux.md S-26 "The agreement for places", new-places.md section 6, decision I-44): the photo
// agreement's manner with the place_agree.* words: checked before anyone sees it, what is published and under which licence,
// the promises, the links to the rules and the CC0 deed, "I agree" and "Not now". No name is asked: places carry no personal
// credit. The tap on "I agree" is the act of agreeing. Drawn from props; it never writes.
import { t } from '@rocks/core/text'
import ExtLink from '~/components/place/ExtLink.vue'

/** The CC0 deed (decision I-44). */
const LICENCE_DEED = 'https://creativecommons.org/publicdomain/zero/1.0/'

withDefaults(defineProps<{ rulesUrl?: string | null; changed?: boolean; busy?: boolean }>(), { rulesUrl: null, changed: false, busy: false })
const emit = defineEmits<{ agree: []; later: [] }>()
</script>

<template>
  <div class="agree" data-testid="place-agree">
    <p v-if="changed" class="note" role="status" data-testid="place-agree-changed">{{ t('place_agree.changed') }}</p>
    <p>{{ t('place_agree.check') }}</p>
    <p>{{ t('place_agree.public') }}</p>
    <p>{{ t('place_agree.licence') }}</p>
    <p>{{ t('place_agree.means') }}</p>
    <p class="promise">{{ t('place_agree.promise_head') }}</p>
    <ul class="promises">
      <li>{{ t('place_agree.promise_own') }}</li>
      <li>{{ t('place_agree.promise_copy') }}</li>
      <li>{{ t('place_agree.promise_rules') }}</li>
    </ul>
    <p class="links">
      <ExtLink v-if="rulesUrl" :href="rulesUrl" data-testid="place-agree-rules">{{ t('place_agree.rules_link') }}</ExtLink>
      <ExtLink :href="LICENCE_DEED" data-testid="place-agree-licence">{{ t('place_agree.licence_link') }}</ExtLink>
    </p>
    <div class="foot">
      <button type="button" class="primary" data-testid="place-agree-yes" :disabled="busy" @click="emit('agree')">{{ t('place_agree.agree') }}</button>
      <button type="button" class="btn" data-testid="place-agree-later" @click="emit('later')">{{ t('place_agree.later') }}</button>
    </div>
  </div>
</template>

<style scoped>
.agree { display: flex; flex-direction: column; gap: var(--s-2); }
.agree p { margin: 0; }
.note { color: var(--limited-text); font-weight: 600; }
.promise { margin-top: var(--s-2) !important; }
.promises { margin: 0; padding-left: var(--s-5); display: flex; flex-direction: column; gap: var(--s-1); }
.links { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-5); margin: var(--s-2) 0 !important; }
.foot { display: flex; flex-direction: column; gap: var(--s-3); margin-top: var(--s-3); }
.primary {
  width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit;
  font-weight: 600;
}
.btn {
  width: 100%; min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
  font: inherit;
}
</style>
