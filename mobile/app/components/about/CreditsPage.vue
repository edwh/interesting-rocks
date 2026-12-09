<script setup lang="ts">
// S-21 Credits and sources, the container (ux.md section C, P): the credits model from the layers of the places
// on the phone (so it is right after an update) through core's buildCredits, and links opened outside the app.
import { computed } from 'vue'
import { buildCredits } from '@rocks/core/credits'
import type { CreditsLayerInput } from '@rocks/core/credits'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import CreditsView from './CreditsView.vue'

const props = defineProps<{ layers: readonly CreditsLayerInput[] | null; licenceNotice: string | null }>()

/**
 * The manifest's fixed licence list (data.md section 1.9). The places database does not carry it (PlacesInfo has
 * the layers and the notice), so the same list is kept here to link each layer's licence words.
 */
const DATA_LICENCES = [
  { name: 'Open Database Licence 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
  { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { name: 'Open Government Licence v3.0', url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/' },
  { name: 'Public Domain Dedication and Licence 1.0', url: 'https://opendatacommons.org/licenses/pddl/1-0/' },
]

const { config, links, log } = useServices()
const credits = computed(() =>
  props.layers === null ? null : buildCredits({ layers: props.layers, dataLicences: DATA_LICENCES, licenceNotice: props.licenceNotice }, []),
)

function open(url: string): void {
  void links.openExternal(url).catch((e: unknown) => log.warn('credits', 'could not open a link', { error: String(e) }))
}
</script>

<template>
  <p v-if="credits === null" role="status">{{ t('common.loading') }}</p>
  <CreditsView v-else :credits="credits" @open-link="open" @open-source="open(config.websiteUrl)" />
</template>
