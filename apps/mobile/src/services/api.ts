import { siteAddress, type Server } from './device'
import { readCameraSession, type CameraSession, type RaceState } from './protocol'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function request<T>(server: Server, path: string, token?: string, body?: object): Promise<T> {
  const url = siteAddress(server.apiUrl)
  const control = new AbortController()
  const timeout = setTimeout(() => control.abort(), 10000)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  try {
    const endpoint = new URL('/api/' + path, url).toString()
    const response = await fetch(endpoint, {
      headers, signal: control.signal,
      method: body ? 'POST' : 'GET', body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    })
    if (response.url && response.url !== endpoint) throw new Error('Unexpected API redirect.')
    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw new ApiError(response.status, typeof error?.detail === 'string' ? error.detail : 'The server rejected the request.')
    }
    return await response.json() as T
  } catch (cause) {
    if (cause instanceof ApiError) throw cause
    throw new Error('Could not reach the server. Check your Wi-Fi and try again.')
  } finally {
    clearTimeout(timeout)
  }
}

export async function createCamera(server: Server) {
  return readCameraSession(await request(server, 'devices/sessions/', undefined, {}))
}

export async function refreshCamera(server: Server, camera: CameraSession) {
  return readCameraSession(await request(server, 'devices/sessions/' + camera.session_id + '/', camera.token), camera.token)
}

export function cameraSocket(server: Server, camera: CameraSession): WebSocket {
  const url = siteAddress(server.apiUrl)
  const address = (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host +
    '/ws/sessions/' + camera.active_session_id + '/'
  const open = WebSocket as unknown as new (url: string, protocols: string[], options: object) => WebSocket
  return new open(address, [], { headers: { Origin: siteAddress(server.controllerUrl).origin } })
}

export function activeRace(server: Server, camera: CameraSession) {
  return request<RaceState>(server, 'races/sessions/' + camera.active_session_id + '/current/', camera.token)
}
