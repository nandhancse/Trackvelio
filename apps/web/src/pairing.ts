export type PairedSession = {
  sessionId: string
  controllerToken: string
  device: DeviceInfo
}

export type DeviceInfo = {
  device_id: string
  name: string
  role: 'CAMERA' | 'CONTROLLER'
  connection_status: 'online' | 'unstable' | 'disconnected' | 'reconnecting'
  last_seen: string | null
  last_sync_at?: string | null
  queue_pending?: number | null
  queue_failed?: number | null
}

export type CameraSession = {
  sessionId: string
  activeSessionId: string
  cameraToken: string
  device: DeviceInfo
  status: 'waiting' | 'paired' | 'expired'
  code: string | null
  expiresAt: string
}

export function readTabGrant<T>(key: string, persistent = false): T | null {
  try { return JSON.parse((persistent ? localStorage : sessionStorage).getItem(key) ?? 'null') }
  catch { return null }
}

export function saveTabGrant(key: string, grant: object | null, persistent = false) {
  try {
    const storage = persistent ? localStorage : sessionStorage
    if (grant) storage.setItem(key, JSON.stringify(grant))
    else storage.removeItem(key)
  } catch { /* An open tab can still connect in memory. */ }
}

export function isDevice(value: unknown): value is DeviceInfo {
  if (!value || typeof value !== 'object') return false
  const device = value as Partial<DeviceInfo>
  return typeof device.device_id === 'string' && typeof device.name === 'string'
    && (device.role === 'CAMERA' || device.role === 'CONTROLLER')
    && ['online', 'unstable', 'disconnected', 'reconnecting'].includes(device.connection_status ?? '')
    && (device.last_seen === null || typeof device.last_seen === 'string')
}

async function responseData(response: Response) {
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof data?.detail === 'string' ? data.detail : 'Pairing service unavailable. Check the server address and try again.'
    throw new Error(detail)
  }
  return data
}

function cameraSession(data: Awaited<ReturnType<typeof responseData>>, cameraToken: string): CameraSession {
  if (typeof data?.session_id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(cameraToken)
    || typeof data.active_session_id !== 'string' || !isDevice(data.device) || data.device.role !== 'CAMERA'
    || !['waiting', 'paired', 'expired'].includes(data.status)
    || typeof data.code_expires_at !== 'string' || Number.isNaN(Date.parse(data.code_expires_at))
    || (data.status === 'waiting' && (typeof data.connection_code !== 'string' || !/^[0-9]{6}$/.test(data.connection_code)))) {
    throw new Error('Django did not return a usable camera session.')
  }
  return {
    sessionId: data.session_id,
    activeSessionId: data.active_session_id,
    cameraToken,
    device: data.device,
    status: data.status,
    code: data.status === 'waiting' ? data.connection_code : null,
    expiresAt: data.code_expires_at,
  }
}

export async function createCameraSession(): Promise<CameraSession> {
  const data = await responseData(await fetch('/api/devices/sessions/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(10000),
  }))
  if (typeof data?.session_token !== 'string' || data.status !== 'waiting') {
    throw new Error('Django did not create a waiting camera session.')
  }
  return cameraSession(data, data.session_token)
}

export async function readCameraSession(session: CameraSession, signal: AbortSignal): Promise<CameraSession> {
  const data = await responseData(await fetch(`/api/devices/sessions/${encodeURIComponent(session.sessionId)}/`, {
    headers: { Authorization: `Bearer ${session.cameraToken}` },
    signal,
  }))
  if (data?.session_id !== session.sessionId) throw new Error('This camera session is unavailable.')
  return cameraSession(data, session.cameraToken)
}

export function teacherLink(code?: string) {
  const link = new URL(location.pathname, location.origin)
  link.searchParams.set('connect', '1')
  if (code) link.hash = `pair=${code}`
  return link
}

export function codeFromTeacherLink(value: string): string | null {
  try {
    const url = new URL(value)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.searchParams.get('connect') !== '1') return null
    return /^#pair=([0-9]{6})$/.exec(url.hash)?.[1] ?? null
  } catch {
    return null
  }
}

export async function pairWithCode(code: string, signal: AbortSignal): Promise<PairedSession> {
  const response = await fetch('/api/devices/pair/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connection_code: code }),
    signal,
  })
  const data = await responseData(response)
  if (data?.status !== 'paired' || data.is_active !== true || typeof data.session_id !== 'string'
    || !isDevice(data.device) || data.device.role !== 'CONTROLLER'
    || typeof data.controller_token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.controller_token)) {
    throw new Error('The server did not confirm pairing.')
  }
  return { sessionId: data.session_id, controllerToken: data.controller_token, device: data.device }
}

export async function addCamera(session: PairedSession, code: string, signal: AbortSignal): Promise<DeviceInfo> {
  const data = await responseData(await fetch(`/api/devices/sessions/${encodeURIComponent(session.sessionId)}/cameras/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.controllerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ connection_code: code }),
    signal,
  }))
  if (data?.session_id !== session.sessionId || !isDevice(data.device) || data.device.role !== 'CAMERA') {
    throw new Error('Django did not confirm the camera was added.')
  }
  return data.device
}
