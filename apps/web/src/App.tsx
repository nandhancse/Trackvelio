import { useState } from 'react'
import { flushSync } from 'react-dom'
import { ConnectDialog } from './ConnectDialog'
import { Controller } from './Controller'
import { Landing } from './Landing'

export function App() {
  const [joining, setJoining] = useState(() => new URLSearchParams(location.search).get('connect') === '1')
  const [connected, setConnected] = useState(false)
  const [disconnected, setDisconnected] = useState(false)

  function closeJoin() {
    setJoining(false)
    const url = new URL(location.href)
    if (url.searchParams.has('connect')) {
      url.searchParams.delete('connect')
      history.replaceState(null, '', url)
    }
  }

  return connected ? <Controller onExit={() => { setConnected(false); setDisconnected(true); setJoining(true) }} /> : <>
    <Landing onConnect={() => flushSync(() => setJoining(true))} />
    {joining && <ConnectDialog reconnecting={disconnected} onClose={closeJoin} onConnected={() => {
      closeJoin()
      setConnected(true)
      window.scrollTo(0, 0)
    }} />}
  </>
}
