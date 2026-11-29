export const DEMO_CODE = '482731'
export const DISTANCES = [100, 200, 400, 500, 800, 1500, 1600, 3000, 5000] as const

export type RaceConfig = {
  format: 'single' | 'laps'
  distance: number
  trackLength: number
  crossings: number
  firstCrossing?: number
  minLapIntervalMs?: number
}

export type Runner = {
  id: string
  photo: number
  number: string | null
  laps: number
  rank: number | null
  finishMs: number | null
  review: boolean
}

export type RaceRecord = {
  id: string
  sequence: number
  date: string
  elapsedMs: number
  config: RaceConfig
  runners: Runner[]
}

export const DEFAULT_CONFIG: RaceConfig = { format: 'single', distance: 100, trackLength: 400, crossings: 1 }
const DEMO_NUMBERS = ['108', '024', null]

export function suggestedCrossings(distance: number, trackLength: number) {
  return trackLength > 0 && distance > 0 ? Math.ceil(distance / trackLength) : 1
}

export function validConfig(config: RaceConfig) {
  const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0
  return positiveInteger(config.distance) && (config.format === 'single' ||
    (positiveInteger(config.trackLength) && positiveInteger(config.crossings)))
}

export function formatElapsed(ms: number) {
  const centiseconds = Math.max(0, Math.floor(ms / 10))
  const minutes = Math.floor(centiseconds / 6000)
  const seconds = Math.floor(centiseconds / 100) % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds % 100).padStart(2, '0')}`
}

export function runnerPhoto(photo: number) {
  return `/media/runner-${photo}.webp`
}

export function simulateRunners(config: RaceConfig, elapsedMs: number): Runner[] {
  const lapRace = config.format === 'laps'
  const required = lapRace ? config.crossings : 1
  const runners = DEMO_NUMBERS.flatMap((number, index): Runner[] => {
    const first = 3500 + index * 1400
    if (elapsedMs < first) return []
    const interval = 2700 + index * 185
    const crossings = Math.min(required, 1 + Math.floor((elapsedMs - first) / interval))
    const finishMs = crossings === required ? first + (required - 1) * interval : null
    return [{ id: `R${index + 1}`, photo: index + 1, number, laps: lapRace ? crossings : 0,
      rank: null, finishMs, review: number === null }]
  }).sort((a, b) => (a.finishMs ?? Infinity) - (b.finishMs ?? Infinity))
  return runners.map((runner, index) => ({ ...runner, rank: runner.finishMs === null ? null : index + 1 }))
}

const HISTORY_KEY = 'trackvelio-demo-history-v1'
const CONFIG_KEY = 'trackvelio-demo-config-v1'

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T : fallback
  } catch {
    return fallback
  }
}

export function loadHistory(): RaceRecord[] {
  const records = readStored<RaceRecord[]>(HISTORY_KEY, [])
  return Array.isArray(records) ? records : []
}

export function loadConfig(): RaceConfig {
  const config = readStored<RaceConfig>(CONFIG_KEY, DEFAULT_CONFIG)
  return config && ['single', 'laps'].includes(config.format) && validConfig(config) ? config : DEFAULT_CONFIG
}

export function saveDemoData(history: RaceRecord[], config: RaceConfig) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
    if (validConfig(config)) localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
    return true
  } catch {
    return false
  }
}
