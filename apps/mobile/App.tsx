import { useEffect, useState } from 'react'
import { BackHandler, ScrollView, StatusBar, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import { Button, Copy, Heading, Label, Panel, styles } from './src/components/ui'
import { CameraMode } from './src/screens/CameraMode'
import { dashboardLink, siteAddress } from './src/services/device'

type Role = 'entrance' | 'camera' | 'teacher'

export default function App() {
  const [role, setRole] = useState<Role>('entrance')
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (role === 'entrance') return false
      setRole('entrance')
      return true
    })
    return () => back.remove()
  }, [role])
  return <SafeAreaProvider>
    <SafeAreaView style={styles.page}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.bar}>
        {role !== 'entrance' && <Button title="Back" onPress={() => setRole('entrance')} />}
        <Text style={styles.brand}>TRACKVELIO.</Text>
      </View>
      {role === 'teacher' ? <TeacherDashboard /> : role === 'camera' ? <CameraMode /> :
        <ScrollView contentContainerStyle={styles.content}>
          <Label>Intelligence in Motion.</Label>
          <Heading>Beyond the Finish Line.</Heading>
          <Panel><Button title="Camera Mode" primary onPress={() => setRole('camera')} />
            <Copy>Pair a phone, position the camera, and capture race evidence.</Copy></Panel>
          <Panel><Button title="Teacher Dashboard" onPress={() => setRole('teacher')} />
            <Copy>Connect cameras, run races, and review results.</Copy></Panel>
        </ScrollView>}
    </SafeAreaView>
  </SafeAreaProvider>
}

function TeacherDashboard() {
  const [attempt, retry] = useState(0)
  let link: string
  let origin: string
  try { link = dashboardLink(); origin = siteAddress(link).origin }
  catch {
    return <View style={styles.content}><Copy>Configure the Teacher Dashboard URL before opening this role.</Copy></View>
  }
  const failure = () => <View style={styles.content}>
    <Copy>Could not open the Teacher Dashboard. Check that its server is running and reachable.</Copy>
    <Button title="Try again" onPress={() => retry(value => value + 1)} />
  </View>
  return <WebView key={attempt} source={{ uri: link }} originWhitelist={[origin]} javaScriptEnabled
    mixedContentMode="never" setSupportMultipleWindows={false} allowFileAccess={false} renderError={failure}
    onShouldStartLoadWithRequest={request => {
      try { return siteAddress(request.url).origin === origin }
      catch { return false }
    }} />
}
