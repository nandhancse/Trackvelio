import type { PropsWithChildren } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

export const ink = '#171717'
export const paper = '#F7F7F5'
export const grey = '#535353'

export function Label({ children }: PropsWithChildren) {
  return <Text style={styles.label}>{children}</Text>
}
export function Heading({ children }: PropsWithChildren) {
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>
}
export function Copy({ children }: PropsWithChildren) {
  return <Text style={styles.copy}>{children}</Text>
}
export function Panel({ children }: PropsWithChildren) {
  return <View style={styles.panel}>{children}</View>
}
export function Button({ title, onPress, primary, disabled }: {
  title: string; onPress: () => void; primary?: boolean; disabled?: boolean
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, primary && styles.primary, (pressed || disabled) && { opacity: 0.55 }]}>
    <Text style={[styles.action, primary && { color: 'white' }]}>{title}</Text>
  </Pressable>
}
export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: paper },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 22, gap: 16 },
  bar: { minHeight: 60, paddingHorizontal: 20, gap: 16, flexDirection: 'row', alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#C9C9C7' },
  brand: { fontFamily: 'barlow_extrabold_italic', fontSize: 28, color: ink },
  label: { fontWeight: '700', color: grey, letterSpacing: 1.1, textTransform: 'uppercase', fontSize: 13 },
  heading: { fontWeight: '800', color: ink, fontSize: 30 },
  copy: { color: grey, fontSize: 16, lineHeight: 23 },
  panel: { backgroundColor: 'white', padding: 18, gap: 12, borderRadius: 20, borderWidth: 1, borderColor: '#E4E4E2' },
  button: { backgroundColor: 'white', minHeight: 46, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16,
    borderRadius: 12, borderColor: '#C9C9C7', borderWidth: 1 },
  primary: { backgroundColor: ink, borderColor: ink },
  action: { fontWeight: '700', color: ink, textAlign: 'center', fontSize: 16 },
})
