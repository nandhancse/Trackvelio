import { useEffect, useRef, useState } from 'react'
import { cameraSocket } from './api'
import type { EvidenceCounts, Server } from './device'
import { acknowledgments, type CameraSession, type Device, type Race, type RaceState } from './protocol'

type Envelope = {
  type: string
  session_id: string
  message_id?: string
  devices?: Device[]
  heartbeat_interval_ms?: number
  connection_timeout_ms?: number
  state?: RaceState
}
type Connection = { status: string; race: Race | null; online: boolean; revoked: boolean }
const monotonic = (globalThis as unknown as { performance: { now(): number } }).performance

export function useRaceConnection(server: Server, camera: CameraSession, ready: boolean, evidence: EvidenceCounts) {
  const [link, setLink] = useState<Connection>({ status: 'Waiting for the camera', race: null, online: false, revoked: false })
  const queue = useRef(evidence)
  queue.current = evidence

  useEffect(() => {
    if (!ready) {
      setLink(previous => ({ ...previous, status: 'Camera unavailable', online: false }))
      return
    }
    let disposed = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let watch: ReturnType<typeof setInterval> | undefined
    let failures = 0

    function open() {
      if (disposed) return
      let ws: WebSocket
      try { ws = cameraSocket(server, camera) }
      catch {
        setLink(previous => ({ ...previous, status: 'Check the server addresses', online: false }))
        return
      }
      socket = ws
      let lastReceive = monotonic.now()
      let nextBeat = lastReceive + 5000
      let heartbeat = 5000
      let timeout = 25000
      let authorized = false
      let newestTime = ''
      const send = (message: object) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)) }
      setLink(previous => ({ ...previous, status: failures ? 'Reconnecting…' : 'Connecting…', online: false }))
      watch = setInterval(() => {
        const now = monotonic.now()
        if (now - lastReceive > (authorized ? timeout : 9000)) {
          ws.close()
        } else if (authorized && now >= nextBeat) {
          send({ type: 'heartbeat', queue: queue.current })
          nextBeat = now + heartbeat
        }
      }, 500)
      ws.onopen = () => send({ type: 'authenticate', token: camera.token })
      ws.onmessage = message => {
        if (disposed) return
        try {
          const event = JSON.parse(String(message.data)) as Envelope
          if (event.session_id !== camera.active_session_id) return
          if (event.type === 'session.updated') {
            authorized = event.devices?.some(item => item.device_id === camera.device.device_id &&
              item.connection_status === 'online') === true
            if (authorized) {
              lastReceive = monotonic.now()
              heartbeat = event.heartbeat_interval_ms ?? 5000
              timeout = event.connection_timeout_ms ?? 25000
              nextBeat = lastReceive + heartbeat
            }
          }
          if (authorized && event.type === 'heartbeat') lastReceive = monotonic.now()
          if (authorized && event.type === 'test.message' && typeof event.message_id === 'string') {
            send({ type: 'test.acknowledged', reply_to: event.message_id })
          }
          const state = event.state
          if (authorized && state && ['race.configured', 'race.updated'].includes(event.type) && state.server_time >= newestTime) {
            newestTime = state.server_time
            lastReceive = monotonic.now()
            const race = state.current_race
            const participating = race?.participants.some(item => item.device_id === camera.device.device_id)
            setLink({ status: 'Online', race: participating ? race : null, online: true, revoked: false })
            failures = 0
            for (const ack of acknowledgments(state, camera.device.device_id)) send(ack)
          }
        } catch { /* A malformed message cannot authorize a session or acknowledge a race. */ }
      }
      ws.onerror = () => { if (ws.readyState < 2) ws.close() }
      ws.onclose = event => {
        clearInterval(watch)
        if (disposed) return
        if (event.code === 4401) {
          setLink({ status: 'Camera authorization expired or was revoked', online: false, revoked: true, race: null })
          return
        }
        setLink(previous => ({ ...previous, status: 'Reconnecting…', online: false }))
        retry = setTimeout(open, Math.min(20000, 750 * 2 ** Math.min(failures++, 5)) + Math.random() * 200)
      }
    }

    open()
    return () => {
      disposed = true
      clearTimeout(retry)
      clearInterval(watch)
      socket?.close()
    }
  }, [server, camera, ready])
  return link
}
