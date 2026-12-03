import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Keyboard, QrCode, X } from 'lucide-react'
import { DEMO_CODE } from './race'
import { addCamera, pairWithCode } from './pairing'
import type { DeviceInfo, PairedSession } from './pairing'

export function ConnectDialog({ onClose, onConnected, reconnecting = false, demo = false, initialCode = '', addTo, onCameraAdded }: {
  onClose: () => void; onConnected?: (session: PairedSession | 'demo') => void
  reconnecting?: boolean; demo?: boolean; initialCode?: string; addTo?: PairedSession
  onCameraAdded?: (device: DeviceInfo) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const timer = useRef<number>(undefined)
  const pendingRequest = useRef<AbortController>(null)
  const dismiss = useRef<number>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const qrFile = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'code' | 'qr'>('code')
  const [code, setCode] = useState(initialCode)
  const [slot, setSlot] = useState(-1)
  const [status, setStatus] = useState<'idle' | 'pending' | 'reading' | 'error'>('idle')
  const [error, setError] = useState('')
  const busy = status === 'pending' || status === 'reading'

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      window.clearTimeout(timer.current)
      window.clearTimeout(dismiss.current)
      const request = pendingRequest.current
      pendingRequest.current = null
      request?.abort()
      timer.current = undefined
    }
  }, [])

  useLayoutEffect(() => { if (mode === 'code') input.current?.focus() }, [mode])

  function connectDemo(accepted: boolean) {
    if (!demo || timer.current !== undefined) return
    setStatus('pending')
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      if (accepted) onConnected?.('demo')
      else {
        setError('Connection failed. Check the six digits and try again.')
        setStatus('error')
      }
    }, 650)
  }

  function changeCode(raw: string, caret: number) {
    const digits = raw.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    setSlot(Math.min(caret, digits.length, 5))
    setStatus('idle')
  }

  function close() {
    if (!demo && (pendingRequest.current || status === 'reading')) return
    window.clearTimeout(timer.current)
    timer.current = undefined
    dialog.current?.close()
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180
    dismiss.current = window.setTimeout(onClose, duration)
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (code.length !== 6 || status === 'pending' || pendingRequest.current) return
    if (demo) {
      connectDemo(code === DEMO_CODE)
      return
    }

    const request = new AbortController()
    pendingRequest.current = request
    setStatus('pending')
    const timeout = window.setTimeout(() => request.abort(), 12000)
    try {
      if (addTo) {
        const camera = await addCamera(addTo, code, request.signal)
        if (!request.signal.aborted) onCameraAdded?.(camera)
      } else {
        const session = await pairWithCode(code, request.signal)
        if (!request.signal.aborted) onConnected?.(session)
      }
    } catch (reason) {
      if (pendingRequest.current !== request) return
      setError(request.signal.aborted ? 'Connection timed out. Check the camera session before trying again.'
        : reason instanceof TypeError ? 'Could not reach TrackVelio. Check your connection and try again.'
          : reason instanceof Error ? reason.message : 'Pairing failed. Try again.')
      setStatus('error')
    } finally {
      window.clearTimeout(timeout)
      if (pendingRequest.current === request) pendingRequest.current = null
    }
  }

  function openCode() {
    flushSync(() => { setMode('code'); setStatus('idle') })
    input.current?.focus()
  }

  async function readQr(file: File) {
    setStatus('reading')
    try {
      const { scanPairingQr } = await import('./scanPairingQr')
      const scanned = await scanPairingQr(file)
      if (!scanned) throw new Error()
      changeCode(scanned, scanned.length)
      setMode('code')
    } catch {
      setError('Could not read a TrackVelio session QR. Try another image or choose Type Code.')
      setStatus('error')
    }
  }

  return <dialog className="connect-dialog" ref={dialog} aria-labelledby="connect-title"
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === dialog.current) close() }}>
    <div className="dialog-content">
      <button className="icon-button dialog-close" aria-label="Close connection dialog" disabled={!demo && busy} onClick={close}><X size={23} aria-hidden="true" /></button>
      <p className="eyebrow">{demo ? 'Simulated pairing' : 'Teacher Dashboard'}</p>
      <h2 className="section-title" id="connect-title">{addTo ? 'Add Camera' : 'Connect camera'}</h2>
        <div className="segmented" role="group" aria-label="Connection method">
          <button aria-pressed={mode === 'code'} disabled={busy} onClick={openCode}><Keyboard size={17} aria-hidden="true" /> Type Code</button>
          <button aria-pressed={mode === 'qr'} disabled={busy} onClick={() => { setMode('qr'); setStatus('idle') }}><QrCode size={17} aria-hidden="true" /> Scan QR Code</button>
        </div>
        {mode === 'code' ? <form onSubmit={onSubmit} className="connection-form" key="code">
          <p>Enter the six-digit code shown in Camera Mode.{demo && <> Demo code <strong className="numeric">{DEMO_CODE}</strong>.</>}</p>
          <label htmlFor="camera-code">Six-digit connection code</label>
          <div className="code-entry">
            <div className="code-slots numeric" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => <span key={index} data-active={slot === index}>{code[index]}</span>)}
            </div>
            <input ref={input} autoComplete="one-time-code" id="camera-code" className="code-input" inputMode="numeric" value={code}
              aria-describedby="pairing-status" aria-invalid={status === 'error'} readOnly={status === 'pending'}
              onFocus={event => setSlot(Math.min(event.currentTarget.selectionStart ?? 0, 5))}
              onBlur={() => setSlot(-1)} onSelect={event => setSlot(Math.min(event.currentTarget.selectionStart ?? 0, 5))}
              onChange={event => changeCode(event.target.value, event.target.value.slice(0, event.target.selectionStart ?? 0).replace(/\D/g, '').length)}
              onPaste={event => {
                const digits = event.clipboardData.getData('text').replace(/\D/g, '')
                if (digits.length !== 6 || status === 'pending') return
                event.preventDefault()
                changeCode(digits, 6)
                requestAnimationFrame(() => input.current?.setSelectionRange(6, 6))
              }} />
          </div>
          <button className="button primary" disabled={code.length !== 6 || status === 'pending'} type="submit">{status === 'pending' ? 'Confirming…' : addTo ? 'Add Camera' : 'Connect'}</button>
        </form> : demo ? <div className="connection-form" key="qr">
          <p>Open the QR scanner in the Camera app and point it at this display.</p>
          <img className="dialog-qr" src="/media/browser-demo-qr.png" width="156" height="156" alt="Demo browser pairing QR code" />
          <button className="button primary" disabled={status === 'pending'} onClick={() => connectDemo(true)}>Simulate camera scan</button>
        </div> : <div className="connection-form" key="qr">
          <p>{addTo ? 'Scan a photo of the new camera’s session QR. Then select Add Camera to join this session.'
            : 'Point your phone’s camera at the session QR, or scan a photo of it here. Then select Connect to pair.'}</p>
          <input ref={qrFile} type="file" accept="image/*" capture="environment" aria-label="Session QR image" hidden
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void readQr(file)
            }} />
          <button className="button secondary" disabled={busy} onClick={() => qrFile.current?.click()}><QrCode size={18} aria-hidden="true" /> Scan QR image</button>
        </div>}
        <p id="pairing-status" className="connection-status" role="status" data-error={status === 'error'}>
          {status === 'pending' ? (demo ? (reconnecting ? 'Reconnecting…' : 'Connecting…') + ' Waiting for simulated camera confirmation.' : 'Checking the session code…')
            : status === 'reading' ? 'Reading the session QR…'
              : status === 'error' ? error
              : code.length > 0 && code.length < 6 && mode === 'code' ? 'Enter all six digits.'
                : reconnecting ? (demo ? 'Disconnected · ready to reconnect' : 'Ask Camera mode for a new code to pair again.') : 'Waiting for connection'}
        </p>
    </div>
  </dialog>
}
