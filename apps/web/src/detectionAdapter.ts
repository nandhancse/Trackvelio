import type { CrossingInput } from './resultsApi'

function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/** Produces the same observation shape that a future on-device detector will submit. */
export function simulatedCrossing(input: {
  chestNumber: string | null; captureMs: number; offline?: boolean; uncertaintyMs?: number;
  trackingId?: string; passageId?: string; kind?: 'finish_plane' | 'departure'; snapshotExpected?: boolean
}): CrossingInput {
  return {
    id: uuid(), runner_tracking_id: input.trackingId ?? `sim-${input.chestNumber ?? 'unknown'}`,
    chest_number: input.chestNumber, crossed_at: new Date(input.captureMs).toISOString(),
    source: 'SIMULATED', checkpoint: 'finish', passage_id: input.passageId ?? uuid(),
    crossing_kind: input.kind ?? 'finish_plane', snapshot_expected: input.snapshotExpected ?? input.kind !== 'departure',
    confidence: '0.9900', clock_uncertainty_ms: input.uncertaintyMs ?? 40, captured_offline: input.offline ?? false,
  }
}

export function repeatedSimulatedPassage(event: CrossingInput) {
  return { ...event, id: uuid() }
}
