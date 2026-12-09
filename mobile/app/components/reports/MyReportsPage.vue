<script setup lang="ts">
// My reports, the container (ux.md S-13): the reports store's list, the owner's news asked for when the screen opens, when the
// app comes back to the front and on Check for news (never more than once a minute: the service keeps that rule), Send now,
// signing in, withdraw and delete with their questions and Undo. Leaving for a place is the route page's (it navigates).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { errorText } from '~/lib/account/errors'
import { SENT_PAGE, type ReportAction } from '~/lib/reports/myReports'
import type { ReportItem } from '~/lib/reports/service'
import { useConnectivityStore } from '~/stores/connectivity'
import { useReportsStore } from '~/stores/reports'
import { useUiStore } from '~/stores/ui'
import MyReportsView from './MyReportsView.vue'

const emit = defineEmits<{ 'open-place': [placeId: string]; continue: [placeId: string] }>()

const { appLife, log } = useServices()
const access = useAccountAccess()
const reports = useReportsStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()
const sentShown = ref(SENT_PAGE)
const busy = ref(false)

async function news(force: boolean): Promise<void> {
  if (!connectivity.online) return
  const r = await reports.refreshNews(force)
  if (r === 'failed' && force) ui.toast(t('error.unreachable'))
}

async function act(run: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await run()
  } catch (e) {
    log.info('reports', 'an action on a report failed', { error: String(e) })
    ui.toast(errorText(e))
  } finally {
    busy.value = false
  }
}

async function onAction(a: ReportAction, item: ReportItem): Promise<void> {
  switch (a) {
    case 'continue':
      emit('continue', item.placeId)
      return
    case 'send_now':
      return act(() => reports.sendNow())
    case 'signin':
      return signIn()
    case 'withdraw': {
      const answer = await ui.confirm({
        title: t('report.withdraw_title'),
        body: t('report.withdraw_body'),
        confirmLabel: t('report.withdraw_yes'),
        cancelLabel: t('report.withdraw_no'),
        destructive: true,
      })
      if (answer !== 'confirm') return
      return act(async () => {
        await reports.withdraw(item.id)
        ui.toast(t('report.withdrawn'))
      })
    }
    case 'delete': {
      const answer = await ui.confirm({
        title: t('report.delete_title'),
        body: t('report.delete_body'),
        confirmLabel: t('report.delete_yes'),
        cancelLabel: t('common.cancel'),
        destructive: true,
      })
      if (answer !== 'confirm') return
      return act(async () => {
        const undo = await reports.remove(item.id)
        if (undo !== null) ui.toast(t('report.deleted'), { label: t('common.undo'), run: () => void undo() })
      })
    }
  }
}

async function signIn(): Promise<void> {
  if (!(await access.requireSignIn('reports'))) return
  await act(() => reports.sendNow())
  await news(true)
}

let offForeground: (() => void) | null = null
onMounted(() => {
  void reports.start().then(() => news(false))
  offForeground = appLife.onForeground(() => void news(false))
})
onBeforeUnmount(() => offForeground?.())

const items = computed(() => reports.items)
</script>

<template>
  <MyReportsView
    :items="items"
    :configured="access.configured.value"
    :signed-in="access.signedIn.value"
    :online="connectivity.online"
    :checking="reports.checking"
    :news-at="reports.newsAt"
    :sent-shown="sentShown"
    @refresh="news(true)"
    @signin="signIn"
    @more="sentShown += SENT_PAGE"
    @action="onAction"
    @open-place="emit('open-place', $event)"
  />
</template>
