// What the place card's report parts need (ux.md S-08): the reports store and the account side, or null when this copy of the
// app has no account side wired (the card's own tests, a build before stage B). The card then simply draws none of them.
import { inject } from 'vue'
import { ACCOUNT_ACCESS_KEY, type AccountAccess } from '~/lib/account/access'
import { useReportsStore } from '~/stores/reports'

export interface CardReports {
  access: AccountAccess
  reports: ReturnType<typeof useReportsStore>
}

export function useCardReports(): CardReports | null {
  const access = inject(ACCOUNT_ACCESS_KEY, null)
  if (access === null) return null
  return { access, reports: useReportsStore() }
}
