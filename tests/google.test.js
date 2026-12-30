import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verify } from 'node:crypto'
import { createSaveUrl } from '../src/google/wallet.js'
import { normalizeCard } from '../src/model.js'
import { rsaPem } from './helpers.js'

const card = normalizeCard({ organization: 'Acme', holderName: 'Ama', points: 5, expires: '2030-01-31', fields: [{ label: 'A', value: 'B' }] })
const PREFIX = 'https://pay.google.com/gp/v/save/'

test('createSaveUrl : JWT RS256 signé et valide', () => {
  const { publicKey, privateKey } = rsaPem()
  const cfg = { issuerId: '3388000000012345678', serviceAccount: { client_email: 'sa@proj.iam.gserviceaccount.com', private_key: privateKey } }
  const r = createSaveUrl(card, cfg, 'https://cards.example.com/')
  assert.equal(r.demo, false)
  assert.ok(r.url.startsWith(PREFIX))
  const jwt = r.url.slice(PREFIX.length)
  const [h, p, s] = jwt.split('.')
  assert.ok(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')), 'signature JWT')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' })
  const claims = JSON.parse(Buffer.from(p, 'base64url'))
  assert.equal(claims.iss, cfg.serviceAccount.client_email)
  assert.equal(claims.aud, 'google')
  assert.equal(claims.typ, 'savetowallet')
  const obj = claims.payload.genericObjects[0]
  assert.equal(obj.id, `${cfg.issuerId}.${card.id}`)
  assert.equal(obj.classId, claims.payload.genericClasses[0].id)
  assert.ok(obj.logo.sourceUri.uri.startsWith('https://cards.example.com/api/cards/'))
  const ids = obj.textModulesData.map(m => m.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('createSaveUrl : mode démo sans configuration', () => {
  for (const cfg of [undefined, {}, { issuerId: 'x' }, { issuerId: '', serviceAccount: { private_key: 'k', client_email: 'e' } }]) {
    const r = createSaveUrl(card, cfg, 'http://localhost:3000')
    assert.equal(r.demo, true)
    assert.equal(r.url, null)
    assert.ok(r.preview?.id)
    assert.equal(r.preview.logo, undefined, 'pas de logo sans URL https')
  }
})
