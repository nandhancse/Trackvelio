import { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, TextInput } from 'react-native'
import { Button, Copy, Heading, Label, Panel, grey, ink, styles } from '../components/ui'
import { configuredServer, dashboardLink, device, siteAddress, type Server } from '../services/device'

export async function checkDashboard(server: Server, control: AbortController) {
  const link = dashboardLink(server)
  const health = new URL('/api/health/', link).toString()
  const options = { signal: control.signal, redirect: 'error' as const }
  const timeout = setTimeout(() => control.abort(), 8000)
  try {
    const [web, api] = await Promise.all([fetch(link, options), fetch(health, options)])
    if (!web.ok || !api.ok || (web.url && web.url !== link) || (api.url && api.url !== health)) return false
    return /<title>\s*TrackVelio\s*<\/title>/i.test(await web.text()) && (await api.json()).status === 'ok'
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}

export function ServerSettings({ server, onSave }: { server: Server; onSave: (next: Server) => void }) {
  const [address, setAddress] = useState(() => {
    try {
      const url = siteAddress(server.controllerUrl)
      return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? '' : url.origin
    } catch { return '' }
  })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [])

  async function save() {
    if (request.current) return
    let next: Server
    try { next = configuredServer(address) }
    catch (error) {
      setMessage(error instanceof Error ? error.message : 'Enter a valid server address.')
      return
    }
    const control = new AbortController()
    request.current = control
    setBusy(true)
    setMessage('')
    try {
      const reachable = await checkDashboard(next, control)
      if (request.current !== control) return
      if (!reachable) {
        setMessage('Could not reach the TrackVelio dashboard and API at this address. Check the address and Wi-Fi.')
        return
      }
      if (control.signal.aborted) return
      await device.saveServer(next.controllerUrl)
      if (!control.signal.aborted) onSave(next)
    } catch {
      if (!control.signal.aborted) setMessage('Could not save the server address.')
    } finally {
      if (request.current === control) {
        request.current = null
        setBusy(false)
      }
    }
  }

  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Heading>Server Settings</Heading>
    <Copy>{device.debug ? 'Use a local test address or a hosted HTTPS dashboard.' : 'Use the TrackVelio cloud address or another hosted TrackVelio dashboard.'}</Copy>
    <Panel>
      <Label>Dashboard address</Label>
      <TextInput accessibilityLabel="Dashboard address" value={address} onChangeText={setAddress}
        editable={!busy} autoCapitalize="none" autoCorrect={false} keyboardType="url"
        placeholder={device.controllerUrl} placeholderTextColor={grey} style={inputStyles.address} />
      {!device.debug && address.trim() !== device.controllerUrl &&
        <Button title="Use TrackVelio cloud address" disabled={busy} onPress={() => setAddress(device.controllerUrl)} />}
      <Button primary title={busy ? 'Checking server…' : 'Save and connect'} disabled={busy || !address.trim()}
        onPress={() => { void save() }} />
      {message ? <Copy>{message}</Copy> : null}
    </Panel>
  </ScrollView>
}

const inputStyles = StyleSheet.create({
  address: { minHeight: 48, borderWidth: 1, borderColor: '#C9C9C7', borderRadius: 12, paddingHorizontal: 12, color: ink, fontSize: 16 },
})
