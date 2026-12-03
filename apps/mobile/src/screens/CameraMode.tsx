import { useState } from 'react'
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { Button, Copy, Heading, Label, Panel, ink, styles } from '../components/ui'
import { LiveCamera } from '../camera/LiveCamera'
import { dashboardLink, device, type Server } from '../services/device'
import { useCameraPairing } from '../services/useCameraPairing'

export function CameraMode({ server }: { server: Server }) {
  const pairing = useCameraPairing(server)
  const { camera, error, expired, working, replace } = pairing
  const [message, setMessage] = useState('')
  if (camera?.status === 'paired' && !expired) return <LiveCamera server={server} camera={camera} revoked={pairing.revoked} />

  let link: string | null = null
  let qr: string | null = null
  try {
    link = dashboardLink(server)
    if (!expired && camera?.connection_code) qr = dashboardLink(server, camera.connection_code)
  } catch { /* The pairing message already reports a missing server configuration. */ }

  return <ScrollView contentContainerStyle={styles.content}>
    <Label>Camera Mode</Label>
    <Heading>Connect a controller</Heading>
    <Copy>Open Teacher Dashboard, then scan the QR or enter the code on that device.</Copy>
    {qr && <Panel>
      <View style={pairingStyles.qr} accessibilityLabel="Camera session pairing QR code">
        <QRCode value={qr} size={172} quietZone={12} color={ink} />
      </View>
      <Text selectable style={pairingStyles.code}>{camera?.connection_code}</Text>
    </Panel>}
    {link && <View style={{ gap: 10 }}>
      <Button title="Copy Link" onPress={() => {
        void device.copy(link).then(() => setMessage('Link copied.'), () => setMessage('Could not copy the link.'))
      }} />
      <Button title="Share Link" onPress={() => { void Share.share({ message: link }) }} />
    </View>}
    <Copy>{error || message || (working ? 'Contacting the pairing service…' :
      expired ? 'This pairing has expired.' : 'Waiting for the teacher to connect.')}</Copy>
    {(!camera || expired) && !working && <Button primary title="Create pairing code" onPress={() => { void replace() }} />}
  </ScrollView>
}
const pairingStyles = StyleSheet.create({
  qr: { alignSelf: 'center' },
  code: { color: ink, fontSize: 34, fontWeight: '800', fontVariant: ['tabular-nums'],
    letterSpacing: 6, textAlign: 'center' },
})
