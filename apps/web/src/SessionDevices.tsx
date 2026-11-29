import { useState } from 'react'
import { ConnectDialog } from './ConnectDialog'
import { realtimeStatusText } from './useSessionSocket'
import type { useSessionSocket } from './useSessionSocket'
import type { DeviceInfo, PairedSession } from './pairing'

export const cameraConnectionLabel: Record<DeviceInfo['connection_status'], string> = {
  online: 'Online', unstable: 'Connection unstable', disconnected: 'Disconnected', reconnecting: 'Reconnecting',
}

export function SessionDevices({ pairing, realtime, active, onExit }: {
  pairing: PairedSession; realtime: ReturnType<typeof useSessionSocket>; active: boolean; onExit: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [feedback, setFeedback] = useState('')
  const cameras = realtime.devices.filter(device => device.role === 'CAMERA')
  const online = realtime.status === 'online'

  return <>
    <p className="connection-status" role="status">{realtimeStatusText[realtime.status]}</p>
    <ul className="session-devices" aria-label="Cameras">
      {cameras.map(camera => <li key={camera.device_id}>
        <div><strong>{camera.name}</strong><span>{online ? cameraConnectionLabel[camera.connection_status] : 'Status unavailable'}</span>
          {camera.last_seen && <span>Last seen {new Date(camera.last_seen).toLocaleTimeString()}</span>}
          <span>{camera.last_sync_at ? `Last evidence sync ${new Date(camera.last_sync_at).toLocaleTimeString()}` : 'No evidence synced yet'}</span>
          {camera.queue_pending != null && <span>{camera.queue_pending} pending evidence
            {camera.queue_failed ? ` · ${camera.queue_failed} failed` : ''}</span>}
        </div>
        <button className="button secondary" aria-label={`Send test to ${camera.name}`}
          disabled={!online || camera.connection_status !== 'online'} onClick={() => realtime.sendTest(camera.device_id)}>Send test</button>
      </li>)}
    </ul>
    <div className="role-actions">
      <button className="button primary" onClick={() => setAdding(true)}>Add Camera</button>
      <button className="button secondary" onClick={() => realtime.sendTest()}
        disabled={!online || !cameras.some(camera => camera.connection_status === 'online')}>Send test to all</button>
    </div>
    {feedback && <p className="device-detail" role="status">{feedback}</p>}
    {realtime.activity.length > 0 && <ul className="session-activity" aria-label="Test messages" aria-live="polite">
      {realtime.activity.map(message => {
        const camera = cameras.find(device => device.device_id === (message.target_device_id || message.device_id))
        return <li key={message.message_id}>{message.type === 'test.acknowledged'
          ? `Acknowledged by ${camera?.name ?? 'camera'}`
          : message.type === 'test.message' ? `Test sent to ${message.target_device_id ? camera?.name ?? 'camera' : 'all cameras'}`
            : message.detail}</li>
      })}
    </ul>}
    <button className="text-button" disabled={active && realtime.status !== 'unauthorized'} onClick={onExit}>Leave session</button>
    {adding && <ConnectDialog addTo={pairing} onClose={() => setAdding(false)}
      onCameraAdded={camera => { setFeedback(`${camera.name} added.`); setAdding(false) }} />}
  </>
}
