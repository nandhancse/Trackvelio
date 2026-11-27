import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { QrCode, X } from 'lucide-react'
import { DEMO_CODE } from './race'

export function ConnectDialog({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const timer = useRef<number>(undefined)
  const [mode, setMode] = useState<'code' | 'qr'>('code')
  const [code, setCode] = useState('')
  const [status, setStatus] = useState<'idle' | 'pending' | 'error'>('idle')

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => { element.close(); window.clearTimeout(timer.current) }
  }, [])

  function connect(accepted: boolean) {
    setStatus('pending')
    timer.current = window.setTimeout(() => accepted ? onConnected() : setStatus('error'), 500)
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (code.length === 6 && status !== 'pending') connect(code === DEMO_CODE)
  }

  return <dialog className="connect-dialog" ref={dialog} aria-labelledby="connect-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === dialog.current) onClose() }}>
    <div className="dialog-content">
      <button className="icon-button dialog-close" aria-label="Close connection dialog" onClick={onClose}><X size={23} /></button>
      <p className="eyebrow">Simulated pairing</p>
      <h2 className="section-title" id="connect-title">Connect camera</h2>
      <div className="segmented" aria-label="Connection method">
        <button aria-pressed={mode === 'code'} disabled={status === 'pending'} onClick={() => { setMode('code'); setStatus('idle') }}>Connection code</button>
        <button aria-pressed={mode === 'qr'} disabled={status === 'pending'} onClick={() => { setMode('qr'); setStatus('idle') }}><QrCode size={16} aria-hidden="true" /> QR pairing</button>
      </div>
      {mode === 'code' ? <form onSubmit={onSubmit} className="connection-form">
        <p>Enter the six-digit code from the Camera app. For this preview, use <strong className="numeric">{DEMO_CODE}</strong>.</p>
        <label htmlFor="camera-code">Six-digit connection code</label>
        <input autoFocus autoComplete="off" id="camera-code" className="code-input numeric" inputMode="numeric" maxLength={6} value={code}
          aria-invalid={status === 'error'} disabled={status === 'pending'} onChange={event => { setCode(event.target.value.replace(/\D/g, '')); setStatus('idle') }} />
        <button className="button primary" disabled={code.length !== 6 || status === 'pending'} type="submit">Connect</button>
      </form> : <div className="connection-form">
        <p>The Camera app scans the QR shown here. Simulate that scan to open the controller demo.</p>
        <img className="dialog-qr" src="/media/browser-demo-qr.png" width="156" height="156" alt="Demo browser pairing QR code" />
        <button className="button primary" disabled={status === 'pending'} onClick={() => connect(true)}>Simulate camera scan</button>
      </div>}
      <p className="connection-status" role="status">{status === 'pending' ? 'Waiting for simulated camera confirmation…' : status === 'error' ? 'Code not recognized. Check the six digits and try again.' : 'Waiting to connect'}</p>
    </div>
  </dialog>
}
