import { defineStore } from 'pinia'

/** Trivial store: the app's name and version. Real state arrives with the features. */
export const useAppStore = defineStore('app', {
  state: () => ({
    name: 'Interesting Rocks',
    version: __APP_VERSION__,
  }),
  getters: {
    title: (s) => `${s.name} ${s.version}`,
  },
})
