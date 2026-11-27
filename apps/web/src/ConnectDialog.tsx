import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Keyboard, QrCode, X } from 'lucide-react'
import { DEMO_CODE } from './race'

export function ConnectDialog({ onClose, onConnected, reconnecting }: {
  onClose: () => void; onConnected: () => void; reconnecting: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const timer = useRef<number>(undefined)
  const dismiss = useRef<number>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'code' | 'qr'>('code')
  const [code, setCode] = useState('')
  const [slot, setSlot] = useState(-1)
  const [status, setStatus] = useState<'idle' | 'pending' | 'error'>('idle')
  const demo = import.meta.env.DEV

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      window.clearTimeout(timer.current)
      window.clearTimeout(dismiss.current)
      timer.current = undefined
    }
  }, [])

  useLayoutEffect(() => { if (mode === 'code') input.current?.focus() }, [mode])

  function connect(accepted: boolean) {
    if (!demo || timer.current !== undefined) return
    setStatus('pending')
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      if (accepted) onConnected()
      else setStatus('error')
    }, 650)
  }

  function changeCode(raw: string, caret: number) {
    const digits = raw.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    setSlot(Math.min(caret, digits.length, 5))
    setStatus('idle')
  }

  function close() {
    window.clearTimeout(timer.current)
    timer.current = undefined
    dialog.current?.close()
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180
    dismiss.current = window.setTimeout(onClose, duration)
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (code.length === 6 && status !== 'pending') connect(code === DEMO_CODE)
  }

  function openCode() {
    flushSync(() => { setMode('code'); setStatus('idle') })
    input.current?.focus()
  }

  return <dialog className="connect-dialog" ref={dialog} aria-labelledby="connect-title"
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === dialog.current) close() }}>
    <div className="dialog-content">
      <button className="icon-button dialog-close" aria-label="Close connection dialog" onClick={close}><X size={23} aria-hidden="true" /></button>
      <p className="eyebrow">{demo ? 'Simulated pairing' : 'Admin Panel'}</p>
      <h2 className="section-title" id="connect-title">Connect camera</h2>
      {!demo ? <p className="connection-status" role="status">Device pairing is unavailable in this build.</p> : <>
        <div className="segmented" role="group" aria-label="Connection method">
          <button aria-pressed={mode === 'code'} disabled={status === 'pending'} onClick={openCode}><Keyboard size={17} aria-hidden="true" /> Type Code</button>
          <button aria-pressed={mode === 'qr'} disabled={status === 'pending'} onClick={() => { setMode('qr'); setStatus('idle') }}><QrCode size={17} aria-hidden="true" /> Scan QR Code</button>
        </div>
        {mode === 'code' ? <form onSubmit={onSubmit} className="connection-form" key="code">
          <p>Enter the six-digit code from the Camera app. Demo code <strong className="numeric">{DEMO_CODE}</strong>.</p>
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
          <button className="button primary" disabled={code.length !== 6 || status === 'pending'} type="submit">{status === 'pending' ? 'Confirming…' : 'Connect'}</button>
        </form> : <div className="connection-form" key="qr">
          <p>Open the QR scanner in the Camera app and point it at this display.</p>
          <img className="dialog-qr" src="/media/browser-demo-qr.png" width="156" height="156" alt="Demo browser pairing QR code" />
          <button className="button primary" disabled={status === 'pending'} onClick={() => connect(true)}>Simulate camera scan</button>
        </div>}
        <p id="pairing-status" className="connection-status" role="status" data-error={status === 'error'}>
          {status === 'pending' ? (reconnecting ? 'Reconnecting…' : 'Connecting…') + ' Waiting for simulated camera confirmation.'
            : status === 'error' ? 'Connection failed. Check the six digits and try again.'
              : code.length > 0 && code.length < 6 && mode === 'code' ? 'Enter all six digits.'
                : reconnecting ? 'Disconnected · ready to reconnect' : 'Waiting for connection'}
        </p>
      </>}
    </div>
  </dialog>
}
