import { ResultsRequestError, sendCrossing, uploadSnapshot } from './resultsApi'
import type { CrossingInput } from './resultsApi'

type Status = 'pending' | 'uploading' | 'acknowledged' | 'failed'
type Transfer = { status: Status; attempts: number; due: number; claim: string; error?: string }
type Lane = 'event' | 'photo'
export type CameraGrant = { sessionId: string; deviceId: string; token: string }
export type QueuedCrossing = {
  id: string
  sessionId: string
  deviceId: string
  raceId: string
  data: CrossingInput
  queuedAt: number
  event: Transfer
  photo: Transfer | null
  image: Blob | null
}

const MAX_ROWS = 500
const MAX_LOCAL_IMAGE_BYTES = 50 * 1024 * 1024
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const MAX_ATTEMPTS = 5
const pending = (): Transfer => ({ status: 'pending', attempts: 0, due: 0, claim: '' })
let connection: Promise<IDBDatabase> | undefined

function database() {
  if (!connection) connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('trackvelio-evidence', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('outbox', { keyPath: 'id' })
    request.onsuccess = () => {
      const opened = request.result
      opened.onversionchange = () => { opened.close(); connection = undefined }
      resolve(opened)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => { connection = undefined; throw error })
  return connection
}

async function withEntries<T>(mode: IDBTransactionMode, change: (rows: QueuedCrossing[], store: IDBObjectStore) => T) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('outbox', mode, mode === 'readwrite' ? { durability: 'strict' } : undefined)
    const store = transaction.objectStore('outbox')
    const request = store.getAll()
    let result: T
    let failure: unknown
    request.onsuccess = () => {
      try { result = change(request.result as QueuedCrossing[], store) }
      catch (error) { failure = error; transaction.abort() }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Could not save evidence on this device.'))
  })
}

function owned(row: QueuedCrossing, grant: CameraGrant) {
  return row.deviceId === grant.deviceId && row.sessionId === grant.sessionId
}

export function isPending(row: QueuedCrossing) {
  return row.event.status !== 'acknowledged' || (row.photo !== null && row.photo.status !== 'acknowledged')
}

export function hasFailed(row: QueuedCrossing) {
  return row.event.status === 'failed' || row.photo?.status === 'failed'
}

export function entries(grant: CameraGrant) {
  return withEntries('readonly', rows => rows.filter(row => owned(row, grant)).sort((a, b) => a.queuedAt - b.queuedAt))
}

export function enqueue(grant: CameraGrant, raceId: string, data: CrossingInput) {
  return withEntries('readwrite', (rows, store) => {
    const existing = rows.find(row => row.id === data.id)
    if (existing) throw new Error('This observation is already on this device.')
    const removable = rows.filter(row => !isPending(row)).sort((a, b) => a.queuedAt - b.queuedAt)
    if (rows.length >= MAX_ROWS) {
      if (!removable.length) throw new Error('The evidence queue is full. Sync existing evidence before recording more.')
      store.delete(removable[0].id)
    }
    store.add({ id: data.id, raceId, sessionId: grant.sessionId, deviceId: grant.deviceId,
      data, queuedAt: Date.now(), event: pending(), photo: null, image: null } satisfies QueuedCrossing)
  })
}

export function queuePhoto(grant: CameraGrant, id: string, image: Blob) {
  return withEntries('readwrite', (rows, store) => {
    const row = rows.find(item => item.id === id && owned(item, grant))
    if (!row) throw new Error('The observation is unavailable on this device.')
    if (!image.size || image.size > MAX_PHOTO_BYTES) throw new Error('Use a photograph no larger than 5 MiB.')
    if (row.image || row.photo?.status === 'acknowledged') return
    const used = rows.reduce((total, item) => total + (item.image?.size ?? 0), 0)
    if (used + image.size > MAX_LOCAL_IMAGE_BYTES) throw new Error('Local photo storage is full. Sync existing photos first.')
    store.put({ ...row, image, photo: pending() })
  })
}

export function retryFailed(grant: CameraGrant) {
  return withEntries('readwrite', (rows, store) => {
    for (const row of rows) {
      if (!owned(row, grant) || !hasFailed(row)) continue
      if (row.event.status === 'failed') row.event = pending()
      if (row.photo?.status === 'failed') row.photo = pending()
      store.put(row)
    }
  })
}

export function resend(grant: CameraGrant, id: string) {
  return withEntries('readwrite', (rows, store) => {
    const row = rows.find(item => item.id === id && owned(item, grant))
    if (row?.event.status === 'acknowledged') store.put({ ...row, event: pending() })
  })
}

function claimNext(grant: CameraGrant) {
  return withEntries('readwrite', (rows, store) => {
    const now = Date.now()
    let expired = false
    for (const row of rows.sort((a, b) => a.queuedAt - b.queuedAt)) {
      if (!owned(row, grant)) continue
      const lane: Lane = row.event.status === 'acknowledged' ? 'photo' : 'event'
      const transfer = row[lane]
      if (!transfer || !['pending', 'uploading'].includes(transfer.status) || transfer.due > now) continue
      if (transfer.attempts >= MAX_ATTEMPTS) {
        row[lane] = { ...transfer, status: 'failed', error: transfer.error ?? 'The last upload was interrupted.' }
        store.put(row)
        expired = true
        continue
      }
      const claim = `${now}-${Math.random()}`
      row[lane] = { ...transfer, status: 'uploading', attempts: transfer.attempts + 1, due: now + 15000, claim }
      store.put(row)
      return { job: { row, lane, claim }, expired }
    }
    return { job: null, expired }
  })
}

export async function syncNext(grant: CameraGrant, signal: AbortSignal, changed: () => Promise<void>) {
  const { job, expired } = await claimNext(grant)
  if (!job) {
    if (expired) await changed()
    return false
  }
  const { row, lane, claim } = job
  let acknowledged = false
  let failure: unknown
  try {
    await changed()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(9000)])
    const result = lane === 'event' ? (await sendCrossing(grant, row.raceId, row.data, deadline)).crossing
      : await uploadSnapshot(grant, row.raceId, row.id, row.image!, deadline)
    acknowledged = result.id === row.id && result.race_id === row.raceId && result.camera_id === row.deviceId
      && (lane === 'event' || result.snapshot_available)
    if (!acknowledged) throw new Error('The server receipt did not match this evidence.')
  } catch (error) {
    failure = error
  }
  await withEntries('readwrite', (rows, store) => {
    const current = rows.find(item => item.id === row.id)
    const transfer = current?.[lane]
    if (!current || transfer?.claim !== claim) return
    const permanent = failure instanceof ResultsRequestError && failure.status >= 400 && failure.status < 500
      && ![408, 429].includes(failure.status)
    const exhausted = permanent || transfer.attempts >= MAX_ATTEMPTS
    const delay = Math.min(30000, 1000 * 2 ** (transfer.attempts - 1)) * (0.75 + Math.random() * 0.25)
    current[lane] = acknowledged ? { ...transfer, status: 'acknowledged', claim: '', error: undefined }
      : signal.aborted ? { ...pending(), attempts: transfer.attempts - 1 }
        : { ...transfer, status: exhausted ? 'failed' : 'pending', due: Date.now() + delay, claim: '',
          error: failure instanceof Error ? failure.message : 'The upload failed.' }
    if (lane === 'photo' && acknowledged) current.image = null
    store.put(current)
  })
  await changed()
  return true
}
