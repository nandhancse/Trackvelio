import { useCallback, useEffect, useRef, useState } from 'react'
import { isDevice } from './pairing'
import type { DeviceInfo } from './pairing'
import { newestRaceState, receivedRaceState } from './raceApi'
import type { RaceState } from './raceApi'
import type { Crossing } from './resultsApi'

type CrossingListener = (crossing: Crossing) => void

type Grant = { sessionId: string; deviceId: string; token: string; role: DeviceInfo['role'] }
type SocketStatus = 'connecting' | 'online' | 'unstable' | 'reconnecting' | 'unauthorized' | 'disconnected'
export type QueueSummary = { pending: number; failed: number }
type Activity = {
  type: 'test.message' | 'test.acknowledged' | 'error'
  device_id: string
  message_id: string
  text?: string
  target_device_id?: string | null
  reply_to?: string
  detail?: string
}

export const realtimeStatusText: Record<SocketStatus, string> = {
  connecting: 'Connecting…',
  online: 'Real-time connection online',
  unstable: 'Connection unstable. Checking the link…',
  reconnecting: 'Connection lost. Reconnecting…',
  unauthorized: 'This device could not authenticate.',
  disconnected: 'Disconnected',
}

export function useSessionSocket(grant: Grant | null) {
  const sessionId = grant?.sessionId
  const deviceId = grant?.deviceId
  const token = grant?.token
  const role = grant?.role
  const currentSocket = useRef<WebSocket | null>(null)
  const queueSummary = useRef<QueueSummary | null>(null)
  const crossingListeners = useRef(new Set<CrossingListener>())
  const [status, setStatus] = useState<SocketStatus>('connecting')
  const [synchronized, setSynchronized] = useState(false)
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [activity, setActivity] = useState<Activity[]>([])
  const [raceState, setRaceState] = useState<RaceState | null>(null)
  const [scoreUpdates, setScoreUpdates] = useState<Record<string, string>>({})
  const subscribeCrossings = useCallback((listener: CrossingListener) => {
    crossingListeners.current.add(listener)
    return () => { crossingListeners.current.delete(listener) }
  }, [])
  const reportQueue = useCallback((summary: QueueSummary | null) => { queueSummary.current = summary }, [])

  useEffect(() => {
    if (!sessionId || !deviceId || !token) return
    const endpoint = new URL(`/ws/sessions/${encodeURIComponent(sessionId)}/`, location.origin)
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    setDevices([])
    setActivity([])
    setRaceState(null)
    setScoreUpdates({})
    setSynchronized(false)
    let stopped = false
    let socket: WebSocket | null = null
    let retry: number | undefined
    let heartbeat: number | undefined
    let watchdog: number | undefined
    let authentication: number | undefined
    let attempts = 0
    let denied = false

    function stopTimers() {
      window.clearTimeout(authentication)
      window.clearInterval(heartbeat)
      window.clearInterval(watchdog)
    }

    function connect() {
      if (stopped || denied || (socket && socket.readyState !== WebSocket.CLOSED)) return
      if (!navigator.onLine) { setStatus('reconnecting'); return }
      setStatus(attempts ? 'reconnecting' : 'connecting')
      setSynchronized(false)
      const connection = new WebSocket(endpoint)
      socket = connection
      let lastReply = performance.now()
      let receivedState = false
      const recovered = new Set<string>()
      authentication = window.setTimeout(() => connection.close(4408), 9000)

      function sendHeartbeat() {
        if (connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify({ type: 'heartbeat', queue: role === 'CAMERA' ? queueSummary.current : undefined }))
        }
      }

      function reconcile(state: RaceState) {
        for (const race of [state.current_race, state.latest_ended_race]) {
          if (!race) continue
          const camera = race.participants.find(item => item.device_id === deviceId)
          if (!camera) continue
          const openGap = camera.monitoring_gaps?.some(gap => gap.ended_at === null)
          const command = race.status === 'running' && ((camera.start_status === 'timed_out' && !camera.start_recovered_at)
            || (openGap && (camera.started_ack_at || camera.start_recovered_at))) ? race.start_command_id
            : race.status === 'ended' && camera.end_status === 'timed_out' && !camera.end_recovered_at ? race.end_command_id : null
          if (!command) continue
          const gapStart = camera.monitoring_gaps?.find(gap => gap.ended_at === null)?.started_at ?? ''
          const key = command + gapStart
          if (recovered.has(key)) continue
          recovered.add(key)
          connection.send(JSON.stringify({ type: 'race.recovered', race_id: race.id, command_id: command }))
        }
      }

      connection.onopen = () => {
        if (!stopped && socket === connection) connection.send(JSON.stringify({ type: 'authenticate', token }))
      }
      connection.onmessage = ({ data }) => {
        if (stopped || socket !== connection || typeof data !== 'string') return
        let message
        try { message = JSON.parse(data) } catch { return }
        if (message?.session_id !== sessionId || typeof message.message_id !== 'string') return

        if (message.type === 'session.updated' && Array.isArray(message.devices) && message.devices.every(isDevice)) {
          const roster = message.devices as DeviceInfo[]
          if (!roster.some(device => device.device_id === deviceId && device.connection_status === 'online')) return
          setDevices(roster)
          if (currentSocket.current !== connection) {
            currentSocket.current = connection
            window.clearTimeout(authentication)
            const interval = message.heartbeat_interval_ms ?? 5000
            const unstableAfter = message.unstable_after_ms ?? 12000
            const timeout = message.connection_timeout_ms ?? 25000
            lastReply = performance.now()
            sendHeartbeat()
            heartbeat = window.setInterval(sendHeartbeat, interval)
            watchdog = window.setInterval(() => {
              const silence = performance.now() - lastReply
              if (silence >= timeout) connection.close(4408)
              else if (silence >= unstableAfter) setStatus('unstable')
            }, Math.min(interval, 1000))
          }
        } else if (currentSocket.current === connection) {
          if (role === 'CONTROLLER' && typeof message.race_id === 'string' &&
            (message.type === 'race.results_updated' || message.type === 'snapshot.available')) {
            setScoreUpdates(previous => ({ ...previous, [message.race_id]: message.message_id }))
          }
          if (message.type === 'heartbeat') {
            lastReply = performance.now()
            attempts = 0
            if (receivedState) setStatus('online')
          } else if (['device.connected', 'device.disconnected', 'device.status'].includes(message.type) && isDevice(message.device)) {
            const device = message.device as DeviceInfo
            setDevices(previous => previous.some(item => item.device_id === device.device_id)
              ? previous.map(item => item.device_id === device.device_id ? device : item)
              : [...previous, device])
          } else if (['test.message', 'test.acknowledged', 'error'].includes(message.type)) {
            setActivity(previous => [message as Activity, ...previous].slice(0, 12))
            if (role === 'CAMERA' && message.type === 'test.message') {
              connection.send(JSON.stringify({ type: 'test.acknowledged', reply_to: message.message_id }))
            }
          } else if ((message.type === 'race.configured' || message.type === 'race.updated')
            && typeof message.state?.server_time === 'string') {
            const state = receivedRaceState(message.state)
            const initial = !receivedState
            setRaceState(previous => initial ? state : newestRaceState(previous, state))
            if (message.type === 'race.updated' && initial) {
              receivedState = true
              setSynchronized(true)
              setStatus('online')
            }
            if (role === 'CAMERA') reconcile(state)
          } else if (role === 'CAMERA' && (message.type === 'race.start' || message.type === 'race.end')) {
            connection.send(JSON.stringify({
              type: message.type === 'race.start' ? 'race.started_ack' : 'race.ended_ack',
              race_id: message.race_id,
              command_id: message.command_id,
            }))
          } else if (role === 'CONTROLLER' && ['crossing.created', 'snapshot.available', 'crossing.updated'].includes(message.type)
            && typeof message.crossing?.id === 'string' && message.crossing.race_id === message.race_id) {
            for (const listener of crossingListeners.current) listener(message.crossing as Crossing)
          }
        }
      }
      connection.onclose = ({ code }) => {
        if (socket !== connection) return
        stopTimers()
        socket = null
        if (currentSocket.current === connection) currentSocket.current = null
        if (stopped) return
        setSynchronized(false)
        if (code === 4401) {
          denied = true
          setStatus('unauthorized')
          return
        }
        setStatus('reconnecting')
        const delay = Math.min(750 * 2 ** Math.min(attempts++, 5), 20000)
        retry = window.setTimeout(connect, delay * (0.75 + Math.random() * 0.25))
      }
    }

    function onOnline() {
      if (!socket) { window.clearTimeout(retry); connect() }
    }
    function onOffline() {
      if (!denied) setStatus('reconnecting')
      if (socket?.readyState === WebSocket.OPEN) socket.close()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    connect()
    return () => {
      stopped = true
      window.clearTimeout(retry)
      stopTimers()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      if (currentSocket.current === socket) currentSocket.current = null
      if (socket?.readyState === WebSocket.OPEN) socket.close()
      else if (socket?.readyState === WebSocket.CONNECTING) {
        const closing = socket
        closing.onopen = () => closing.close()
      }
    }
  }, [sessionId, deviceId, token, role])

  function sendTest(targetDeviceId: string | null = null) {
    const socket = currentSocket.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify({ type: 'test.message', text: 'TrackVelio connection test', target_device_id: targetDeviceId }))
  }
  return { status: grant ? status : 'disconnected' as const, synchronized: Boolean(grant && synchronized && status === 'online'),
    devices, activity, raceState, scoreUpdates, sendTest, subscribeCrossings, reportQueue }
}
