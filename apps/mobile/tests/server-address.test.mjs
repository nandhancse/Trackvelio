import assert from 'node:assert/strict'
import test from 'node:test'
import { serverOrigin } from '../src/services/serverAddress.ts'

test('a device can paste a LAN dashboard link or a hosted address', () => {
  assert.equal(serverOrigin(' http://192.168.1.12:5173/?connect=1 ', true), 'http://192.168.1.12:5173')
  assert.equal(serverOrigin('https://timer.example/?connect=1', false), 'https://timer.example')
  assert.equal(serverOrigin('http://10.0.2.2:5174', true), 'http://10.0.2.2:5174')
})

test('server settings reject credentials, pairing fragments and unsupported transports', () => {
  for (const address of ['trackvelio.example', 'https://user:pass@timer.example',
    'https://timer.example/#pair=123456', 'https://timer.example/api', 'file:///data/trackvelio',
    'http://timer.example', 'http://172.32.1.1:5173']) assert.throws(() => serverOrigin(address, true))
  assert.throws(() => serverOrigin('http://192.168.1.12:5173', false))
})
