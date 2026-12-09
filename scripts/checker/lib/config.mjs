// The checker's settings (scripts/checker/checker.config.json) read against scripts/layers.config.json, and the
// freshness rules that say whether a job is due.
import fs from 'node:fs'
import { DAY_MS } from './util.mjs'

export function loadConfig(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'))
  c.jobs = (c.jobs || []).map((j) => ({ seedRaw: [], reads: [], osm: false, curated: false, ...j }))
  c.notChecked ||= {}
  c.excludedCommands ||= {}
  return c
}

const commandsOf = (layer) => [].concat(layer.fetch || [])

/**
 * Jobs and sources against the layers. Returns { jobs, sourceJob, layerSources, sourceLayers, uncovered }, where
 * uncovered lists every fetch command no job runs and nothing excuses, and every job command the layers do not list
 * (the checker runs only the commands the pipeline already has).
 */
export function plan(config, layers) {
  const uncovered = []
  const jobCommands = new Set(config.jobs.flatMap((j) => j.commands))
  const layerCommands = new Set(layers.flatMap(commandsOf))
  for (const L of layers) {
    if (config.notChecked[L.key]) continue
    for (const c of commandsOf(L)) if (!jobCommands.has(c) && !(c in config.excludedCommands)) uncovered.push(`${L.key}: ${c}`)
  }
  for (const c of jobCommands) if (!layerCommands.has(c)) uncovered.push(`not in layers.config.json: ${c}`)
  const sourceJob = new Map()
  for (const j of config.jobs) for (const s of j.writes) {
    if (sourceJob.has(s)) uncovered.push(`source ${s} is written by two jobs`)
    sourceJob.set(s, j)
  }
  const layerSources = {}
  const sourceLayers = new Map()
  for (const L of layers) {
    const srcs = L.key === 'goldsworthy' ? [] : L.sources || [L.key]
    layerSources[L.key] = srcs
    for (const s of srcs) sourceLayers.set(s, [...(sourceLayers.get(s) || []), L.key])
  }
  return { jobs: config.jobs, sourceJob, layerSources, sourceLayers, uncovered }
}

/** Is a job due? st: { lastAttempt, lastOk } from the checker's state; force: job or source names, or 'all'. */
export function isDue(job, st, now, force = [], { slackDays = 0.5, retryFailedDays = 7 } = {}) {
  if (force.includes('all') || force.includes(job.name) || job.writes.some((s) => force.includes(s))) return { due: true, reason: 'forced' }
  if (!st || !st.lastAttempt) return { due: true, reason: 'never checked' }
  const age = (now - new Date(st.lastAttempt)) / DAY_MS
  const interval = st.lastOk === false ? Math.min(job.intervalDays, retryFailedDays) : job.intervalDays
  if (age >= interval - slackDays) return { due: true, reason: st.lastOk === false ? 'the last check failed' : `last checked ${Math.floor(age)} days ago` }
  return { due: false, reason: `checked ${Math.floor(age)} days ago; due every ${interval} days` }
}
