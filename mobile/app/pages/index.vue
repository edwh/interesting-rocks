<script setup lang="ts">
import { bearingDegrees, distanceMetres, formatDistance } from '@rocks/core'
import { useAppStore } from '~/stores/app'

const app = useAppStore()

// Two fixed points, only to show that the shared core is wired in.
const london = [51.5074, -0.1278] as const
const cerne = [50.8139, -2.4747] as const
const distance = formatDistance(distanceMetres(london, cerne))
const bearing = Math.round(bearingDegrees(london, cerne))
</script>

<template>
  <section>
    <h1 data-testid="app-name">{{ app.name }}</h1>
    <p data-testid="app-version">Version {{ app.version }}</p>
    <p data-testid="distance">London to Cerne Abbas: {{ distance }} at {{ bearing }} degrees</p>
  </section>
</template>
