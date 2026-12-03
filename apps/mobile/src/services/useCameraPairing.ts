import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, createCamera, refreshCamera } from './api'
import { device, siteAddress, type Server } from './device'
import type { CameraSession } from './protocol'
import { scopeFor } from './outbox'

export function useCameraPairing(server: Server) {
  const [camera, setCamera] = useState<CameraSession | null>(null)
  const [working, setWorking] = useState(true)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const savedOrigin = useRef<string | undefined>(undefined)
  const mounted = useRef(false)

  const save = useCallback(async (next: CameraSession, active: () => boolean = () => true) => {
    if (!active()) return
    const origin = siteAddress(server.apiUrl).origin
    await device.saveCamera(JSON.stringify({ origin, camera: next }))
    if (active()) {
      savedOrigin.current = origin
      setCamera(next)
      setExpired(next.status === 'expired')
      setError('')
    }
  }, [server])

  useEffect(() => {
    mounted.current = true
    let active = true
    const isCurrent = () => active
    async function recover() {
      try {
        const saved = await device.loadCamera()
        if (!active) return
        if (!saved) {
          await save(await createCamera(server), isCurrent)
          return
        }
        const previousGrant = JSON.parse(saved) as { origin: string; camera: CameraSession }
        const previous = previousGrant.camera
        savedOrigin.current = previousGrant.origin
        if (previousGrant.origin !== siteAddress(server.apiUrl).origin) {
          setExpired(true)
          setCamera(previous)
          throw new Error('The saved camera belongs to another server address. Create a code for this server.')
        }
        setCamera(previous)
        try { await save(await refreshCamera(server, previous), isCurrent) }
        catch (failure) {
          if (!active) return
          if (failure instanceof ApiError && [401, 404, 410].includes(failure.status)) setExpired(true)
          throw failure
        }
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Could not open Camera Mode.')
      } finally {
        if (active) setWorking(false)
      }
    }
    void recover()
    return () => { active = false; mounted.current = false }
  }, [save, server])

  useEffect(() => {
    if (!camera || expired || camera.status !== 'waiting' || working) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const next = await refreshCamera(server, camera)
        if (active && (next.status !== camera.status || next.active_session_id !== camera.active_session_id)) {
          await save(next, () => active)
        } else if (active) setError('')
      } catch (failure) {
        if (active) {
          setError(failure instanceof Error ? failure.message : 'Could not check pairing.')
          if (failure instanceof ApiError && [401, 404, 410].includes(failure.status)) setExpired(true)
        }
      } finally {
        if (active) timer = setTimeout(check, 1800)
      }
    }
    timer = setTimeout(check, 1200)
    return () => { active = false; clearTimeout(timer) }
  }, [camera, expired, working, save, server])

  const replace = async () => {
    if (working) return
    setWorking(true)
    try {
      if (camera) {
        const { pending, failed } = await device.evidenceCounts(scopeFor(camera, savedOrigin.current ?? siteAddress(server.apiUrl).origin))
        if (pending || failed) {
          throw new Error('This camera has saved evidence. Use its original server and pairing to synchronize it first.')
        }
      }
      if (mounted.current) await save(await createCamera(server), () => mounted.current)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not create a camera code.')
    } finally {
      setWorking(false)
    }
  }

  return { camera, error, expired, working, replace, revoked: () => setExpired(true) }
}
