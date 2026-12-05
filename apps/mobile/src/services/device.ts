import { NativeModules } from 'react-native'
import { serverOrigin } from './serverAddress'

export type EvidenceCounts = { pending: number; failed: number }
export type Server = { apiUrl: string; controllerUrl: string }

export const device = NativeModules.TrackVelioDevice as {
  apiUrl: string
  controllerUrl: string
  debug: boolean
  loadServer(): Promise<string | null>
  saveServer(value: string): Promise<void>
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
  checkPose(): Promise<string | null>
  inspectCapture(imagePath: string): Promise<string>
  inspectLiveCapture(imagePath: string): Promise<string>
  discardLiveCapture(imagePath: string): Promise<void>
  usesRealtimeCameraClock(cameraId: string): Promise<boolean>
}

export function siteAddress(value: string): URL {
  const url = new URL(value)
  if ((url.protocol !== 'https:' && !(device.debug && url.protocol === 'http:')) || url.username || url.password) {
    throw new Error('Use an HTTPS server address for this build.')
  }
  return url
}

export function configuredServer(value: string): Server {
  const origin = serverOrigin(value, device.debug)
  return { apiUrl: origin, controllerUrl: origin }
}

export function dashboardLink(server: Server, code?: string | null): string {
  const url = siteAddress(server.controllerUrl)
  url.searchParams.set('connect', '1')
  return url.toString().split('#')[0] + (code ? '#pair=' + code : '')
}
