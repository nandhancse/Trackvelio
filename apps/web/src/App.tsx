import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { CameraMode } from './CameraMode'
import { ConnectDialog } from './ConnectDialog'
import { Controller } from './Controller'
import { Landing } from './Landing'
import { codeFromTeacherLink, readTabGrant, saveTabGrant } from './pairing'
import type { PairedSession } from './pairing'

const controllerStorageKey = 'trackvelio.controller.v3'

export function App() {
  const [cameraMode] = useState(() => new URLSearchParams(location.search).get('camera') === '1')
  const [initialCode, setInitialCode] = useState(() => codeFromTeacherLink(location.href) ?? '')
  const [joining, setJoining] = useState(() => new URLSearchParams(location.search).get('connect') === '1')
  const [demo] = useState(() => import.meta.env.DEV && !initialCode && new URLSearchParams(location.search).get('demo') === '1')
  const [connection, setConnection] = useState<PairedSession | 'demo' | null>(() =>
    !cameraMode && !demo && !initialCode
      ? readTabGrant<PairedSession>(controllerStorageKey, true) ?? readTabGrant<PairedSession>(controllerStorageKey)
      : null)
  const [disconnected, setDisconnected] = useState(false)

  useEffect(() => {
    if (location.hash.startsWith('#pair=')) {
      const url = new URL(location.href)
      url.hash = ''
      history.replaceState(null, '', url)
    }
  }, [])

  useEffect(() => {
    if (connection && connection !== 'demo') saveTabGrant(controllerStorageKey, connection, true)
  }, [connection])

  function closeJoin() {
    setJoining(false)
    setInitialCode('')
    const url = new URL(location.href)
    if (url.searchParams.has('connect')) {
      url.searchParams.delete('connect')
      history.replaceState(null, '', url)
    }
  }

  if (cameraMode) return <CameraMode />

  return connection ? <Controller pairing={connection === 'demo' ? undefined : connection}
    onExit={() => {
      saveTabGrant(controllerStorageKey, null)
      saveTabGrant(controllerStorageKey, null, true)
      setConnection(null); setDisconnected(true); setJoining(true)
    }} /> : <>
    <Landing onConnect={() => flushSync(() => setJoining(true))} />
    {joining && <ConnectDialog demo={demo} initialCode={initialCode} reconnecting={disconnected} onClose={closeJoin} onConnected={session => {
      closeJoin()
      if (session !== 'demo') saveTabGrant(controllerStorageKey, session)
      setConnection(session)
      window.scrollTo(0, 0)
    }} />}
  </>
}
