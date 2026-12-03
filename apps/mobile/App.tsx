import { useEffect, useState } from 'react'
import { BackHandler, ScrollView, StatusBar, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import { Button, Copy, Heading, Label, Panel, styles } from './src/components/ui'
import { CameraMode } from './src/screens/CameraMode'
import { checkDashboard, ServerSettings } from './src/screens/ServerSettings'
import { configuredServer, dashboardLink, device, siteAddress, type Server } from './src/services/device'

type Role = 'entrance' | 'camera' | 'teacher'
const buildServer: Server = { apiUrl: device.apiUrl, controllerUrl: device.controllerUrl }

export default function App() {
  const [role, setRole] = useState<Role>('entrance')
  const [server, setServer] = useState<Server | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => {
    void device.loadServer().then(saved => setServer(saved ? configuredServer(saved) : buildServer))
      .catch(() => setServer(buildServer))
  }, [])
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsOpen) { setSettingsOpen(false); return true }
      if (role === 'entrance') return false
      setRole('entrance')
      return true
    })
    return () => back.remove()
  }, [role, settingsOpen])
  return <SafeAreaProvider>
    <SafeAreaView style={styles.page}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.bar}>
        {(role !== 'entrance' || settingsOpen) && <Button title="Back"
          onPress={() => settingsOpen ? setSettingsOpen(false) : setRole('entrance')} />}
        <Text style={styles.brand}>TRACKVELIO.</Text>
      </View>
      {!server ? <View style={styles.content}><Copy>Loading TrackVelio…</Copy></View>
        : settingsOpen ? <ServerSettings server={server} onSave={next => { setServer(next); setSettingsOpen(false) }} />
        : role === 'teacher' ? <TeacherDashboard server={server} editServer={() => setSettingsOpen(true)} />
        : role === 'camera' ? <CameraMode server={server} /> :
        <ScrollView contentContainerStyle={styles.content}>
          <Label>Intelligence in Motion.</Label>
          <Heading>Beyond the Finish Line.</Heading>
          <Panel><Button title="Camera Mode" primary onPress={() => setRole('camera')} />
            <Copy>Pair a phone, position the camera, and capture race evidence.</Copy></Panel>
          <Panel><Button title="Teacher Dashboard" onPress={() => setRole('teacher')} />
            <Copy>Connect cameras, run races, and review results.</Copy></Panel>
          <Button title="Server Settings" onPress={() => setSettingsOpen(true)} />
        </ScrollView>}
    </SafeAreaView>
  </SafeAreaProvider>
}

function TeacherDashboard({ server, editServer }: { server: Server; editServer: () => void }) {
  const [attempt, retry] = useState(0)
  const [status, setStatus] = useState<'checking' | 'ready' | 'failed'>('checking')
  useEffect(() => {
    const control = new AbortController()
    let mounted = true
    void checkDashboard(server, control).then(ok => {
      if (mounted) setStatus(ok ? 'ready' : 'failed')
    }, () => { if (mounted) setStatus('failed') })
    return () => { mounted = false; control.abort() }
  }, [attempt, server])
  if (status === 'checking') return <View style={styles.content}><Copy>Connecting to Teacher Dashboard…</Copy></View>
  if (status === 'failed') return <ScrollView contentContainerStyle={styles.content}>
    <Heading>Teacher Dashboard</Heading>
    <Copy>Could not reach the dashboard. Enter the laptop’s Wi-Fi address or the hosted dashboard URL.</Copy>
    <Button primary title="Server Settings" onPress={editServer} />
    <Button title="Try again" onPress={() => { setStatus('checking'); retry(value => value + 1) }} />
  </ScrollView>

  const link = dashboardLink(server)
  const origin = siteAddress(link).origin
  return <WebView source={{ uri: link }} originWhitelist={[origin]} javaScriptEnabled
    mixedContentMode="never" setSupportMultipleWindows={false} allowFileAccess={false}
    onError={() => setStatus('failed')} onHttpError={event => { if (event.nativeEvent.url === link) setStatus('failed') }}
    renderError={() => <View />}
    onShouldStartLoadWithRequest={request => {
      try { return siteAddress(request.url).origin === origin }
      catch { return false }
    }} />
}
