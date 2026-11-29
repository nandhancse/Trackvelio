import { useCallback, useEffect, useState } from 'react'
import { entries, hasFailed, isPending, syncNext } from './cameraOutbox'
import type { CameraGrant, QueuedCrossing } from './cameraOutbox'

export function useCameraOutbox(grant: CameraGrant | null, synchronized: boolean) {
  const { sessionId, deviceId, token } = grant ?? {}
  const [snapshot, setSnapshot] = useState<{ deviceId: string; rows: QueuedCrossing[] } | null>(null)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    if (!sessionId || !deviceId || !token) return
    const rows = await entries({ sessionId, deviceId, token })
    setSnapshot({ deviceId, rows })
    setError('')
  }, [sessionId, deviceId, token])

  useEffect(() => {
    void refresh().catch(() => setError('Local evidence storage is unavailable.'))
  }, [refresh])

  useEffect(() => {
    if (!sessionId || !deviceId || !token || !synchronized) return
    const abort = new AbortController()
    let timer: number | undefined
    async function drain() {
      try {
        if (abort.signal.aborted || !sessionId || !deviceId || !token) return
        const work = await syncNext({ sessionId, deviceId, token }, abort.signal, refresh)
        if (!abort.signal.aborted) timer = window.setTimeout(drain, work ? 0 : 400)
      } catch {
        if (!abort.signal.aborted) {
          setError('Local evidence could not be synchronized. Saved items will be retried.')
          timer = window.setTimeout(drain, 3000)
        }
      }
    }
    void drain()
    return () => { abort.abort(); window.clearTimeout(timer) }
  }, [sessionId, deviceId, token, synchronized, refresh])

  const rows = snapshot?.deviceId === deviceId ? snapshot?.rows ?? [] : []
  return {
    rows, refresh, error, loaded: Boolean(deviceId && snapshot?.deviceId === deviceId),
    pending: rows.filter(isPending).length, failed: rows.filter(hasFailed).length,
  }
}
