import { NativeModules } from 'react-native'

export type EvidenceCounts = { pending: number; failed: number }

export const device = NativeModules.TrackVelioDevice as {
  apiUrl: string
  controllerUrl: string
  debug: boolean
  loadCamera(): Promise<string | null>
  saveCamera(value: string | null): Promise<void>
  setCameraWindow(landscape: boolean, keepAwake: boolean): void
  copy(text: string): Promise<void>
  sampleClock(): Promise<number>
  newEventId(): Promise<string>
  enqueue(scope: string, race: string, id: string, payload: string, imagePath: string): Promise<void>
  nextEvidence(scope: string): Promise<string | null>
  markEvidence(scope: string, id: string, stage: 'event' | 'photo' | 'failed' | 'confirmed'): Promise<void>
  evidenceCounts(scope: string): Promise<EvidenceCounts>
  retryFailedEvidence(scope: string): Promise<void>
  checkPose(): Promise<boolean>
  inspectCapture(imagePath: string): Promise<string>
}

export function siteAddress(value: string): URL {
  const url = new URL(value)
  if ((url.protocol !== 'https:' && !(device.debug && url.protocol === 'http:')) || url.username || url.password) {
    throw new Error('Use an HTTPS server address for this build.')
  }
  return url
}

export function dashboardLink(code?: string | null): string {
  const url = siteAddress(device.controllerUrl)
  url.searchParams.set('connect', '1')
  return url.toString().split('#')[0] + (code ? '#pair=' + code : '')
}
