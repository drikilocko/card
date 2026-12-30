import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeCard, demoCard } from '../src/model.js'

test('normalizeCard applique les valeurs par défaut', () => {
  const c = normalizeCard({ organization: 'Acme' })
  assert.equal(c.type, 'loyalty')
  assert.equal(c.organization, 'Acme')
  assert.equal(c.logoText, 'Acme')
  assert.equal(c.title, 'Carte fidélité')
  assert.match(c.id, /^[0-9a-f-]{36}$/)
  assert.ok(c.memberId.length > 0)
  assert.equal(c.barcode.format, 'QR')
  assert.equal(c.barcode.message, c.memberId)
  assert.deepEqual(c.colors, { background: '#111111', foreground: '#ffffff', label: '#9fc7b6' })
  assert.equal(c.points, null)
  assert.equal(c.expires, null)
  assert.deepEqual(c.fields, [])
  assert.equal(c.logoPng, null)
  assert.ok(!Number.isNaN(Date.parse(c.createdAt)))
})

test('normalizeCard rejette une entreprise manquante (status 400)', () => {
  assert.throws(() => normalizeCard({}), e => e.status === 400 && /entreprise/.test(e.message))
  assert.throws(() => normalizeCard({ organization: '   ' }), e => e.status === 400)
})

test('normalizeCard valide les couleurs', () => {
  const c = normalizeCard({ organization: 'A', colors: { background: '#AbCdEf', foreground: 'red', label: '#12345' } })
  assert.equal(c.colors.background, '#AbCdEf')
  assert.equal(c.colors.foreground, '#ffffff')
  assert.equal(c.colors.label, '#9fc7b6')
})

test('normalizeCard limite les champs à 4 et retire les vides', () => {
  const fields = Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }))
  const c = normalizeCard({ organization: 'A', fields })
  assert.equal(c.fields.length, 4)
  assert.deepEqual(c.fields.map(f => f.key), ['f0', 'f1', 'f2', 'f3'])
  const c2 = normalizeCard({ organization: 'A', fields: [{ label: 'x', value: '' }, { label: 'y', value: 'z' }] })
  assert.deepEqual(c2.fields, [{ key: 'f1', label: 'y', value: 'z' }])
})

test('normalizeCard rejette des points négatifs, garde un id valide avec keepId', () => {
  assert.throws(() => normalizeCard({ organization: 'A', points: -3 }), e => e.status === 400)
  const id = '123e4567-e89b-12d3-a456-426614174000'
  assert.equal(normalizeCard({ organization: 'A', id }, { keepId: true }).id, id)
  assert.notEqual(normalizeCard({ organization: 'A', id }).id, id)
})

test('demoCard est valide', () => {
  const c = demoCard()
  assert.equal(c.organization, 'Dreamspace')
  assert.equal(c.fields.length, 2)
  assert.equal(c.points, 240)
})

test('normalizeCard : adresses de proximité', () => {
  const c = normalizeCard({ organization: 'Dreamspace', locations: '6.1375, 1.2123\nabc\n0, 0\n95, 1' })
  assert.deepEqual(c.locations, [{ latitude: 6.1375, longitude: 1.2123 }])
  assert.match(c.nearbyText, /près de Dreamspace/)
  assert.deepEqual(normalizeCard({ organization: 'X' }).locations, [])
})
