import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Svg, { Circle, Line } from 'react-native-svg'
import { Button, Copy, Label, Panel } from '../components/ui'
import { calibrate, type Calibration, type Point } from '../analysis/geometry'

export function CalibrationOverlay({ width, height, points, editing, onPoint }: {
  width: number
  height: number
  points: readonly Point[]
  editing: boolean
  onPoint(point: Point): void
}) {
  if (width <= 0 || height <= 0 || (!editing && !points.length)) return null
  const target = <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Svg width={width} height={height}>
      {points[0] && points[1] && <Line x1={points[0].x * width} y1={points[0].y * height}
        x2={points[1].x * width} y2={points[1].y * height} stroke="white" strokeWidth={3} />}
      {points.map((point, index) => <Circle key={index} cx={point.x * width} cy={point.y * height}
        r={index === 2 ? 5 : 8} fill={index === 2 ? 'white' : '#171717'} stroke="white" strokeWidth={2} />)}
    </Svg>
  </View>
  return editing ? <Pressable accessibilityLabel="Position finish boundary in the camera preview"
    style={StyleSheet.absoluteFill} onPress={event => {
      const { locationX, locationY } = event.nativeEvent
      onPoint({ x: locationX / width, y: locationY / height })
    }}>{target}</Pressable> : target
}

const instructions = ['Tap one end of the torso-height boundary.', 'Tap the other end of the monitored lanes.',
  'Tap the side from which runners approach.']

export function CalibrationControls({ points, editing, setEditing, reset, confirm }: {
  points: readonly Point[]
  editing: boolean
  setEditing(): void
  reset(): void
  confirm(value: Calibration): void
}) {
  const [error, setError] = useState('')
  return <Panel>
    <Label>Finish boundary</Label>
    <Copy>{editing ? instructions[points.length] ?? 'Confirm the boundary and approach side.' :
      points.length === 3 ? 'Boundary marked for review.' : 'Set the torso-height boundary in the preview.'}</Copy>
    {editing ? <>
      <Button title="Reset points" onPress={() => { setError(''); reset() }} />
      <Button primary title="Confirm boundary" disabled={points.length !== 3} onPress={() => {
        const result = calibrate(points[0], points[1], points[2])
        if (result) { confirm(result); setError('') }
        else setError('Move the endpoints farther apart and mark the approach side away from the line.')
      }} />
    </> : <Button title={points.length ? 'Recalibrate' : 'Mark boundary'} onPress={setEditing} />}
    {!!error && <Copy>{error}</Copy>}
  </Panel>
}
