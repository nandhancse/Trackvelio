import { ApiError, request } from './api'
import { device, siteAddress, type Server } from './device'
import type { CameraSession } from './protocol'

export function scopeFor(camera: CameraSession, origin: string): string {
  return [origin, camera.active_session_id, camera.device.device_id].join('/')
}

type Receipt = { id: string; race_id: string; camera_id: string; snapshot_available: boolean }
type PendingEvidence = { id: string; race: string; payload: object; stage: 'event' | 'photo'; photo: string }

export async function syncEvidence(server: Server, camera: CameraSession, stillConnected: () => boolean): Promise<boolean> {
  const scope = scopeFor(camera, siteAddress(server.apiUrl).origin)
  const pending = await device.nextEvidence(scope)
  if (!pending || !stillConnected()) return false
  const row = JSON.parse(pending) as PendingEvidence
  const base = 'results/sessions/' + camera.active_session_id + '/races/' + row.race + '/crossings/'
  try {
    let receipt: Receipt
    if (row.stage === 'event') {
      receipt = await request(server, base, camera.token, row.payload)
    } else {
      const multipart = new FormData()
      const photo = { uri: 'file://' + row.photo, name: 'capture.jpg', type: 'image/jpeg' }
      multipart.append('snapshot', photo as unknown as Blob)
      receipt = await request(server, base + row.id + '/snapshot/', camera.token, multipart)
    }
    if (receipt.id !== row.id || receipt.race_id !== row.race || receipt.camera_id !== camera.device.device_id ||
        (row.stage === 'photo' && !receipt.snapshot_available)) {
      throw new Error('The server did not confirm the evidence.')
    }
    await device.markEvidence(scope, row.id, row.stage === 'event' ? 'photo' : 'confirmed')
    return true
  } catch (failure) {
    const permanent = failure instanceof ApiError && failure.status >= 400 && failure.status < 500 &&
      ![401, 408, 429].includes(failure.status)
    if (permanent) {
      await device.markEvidence(scope, row.id, 'failed')
      return true
    }
    throw failure
  }
}
