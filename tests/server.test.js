import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'server-'))
process.env.DATA_FILE = join(dir, 'cards.json')
process.env.WALLETWALLET_API_KEY = ''   // jamais d'appel réel à WalletWallet pendant les tests
process.env.ADMIN_PASSWORD = 'test-secret'
const { app } = await import('../server.js')
const { _resetForTests } = await import('../src/store.js')
_resetForTests(process.env.DATA_FILE)

let server, base
before(async () => {
  server = app.listen(0)
  await new Promise(r => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  await new Promise(r => server.close(r))
  _resetForTests()
  rmSync(dir, { recursive: true, force: true })
})

const AUTH = 'Basic ' + Buffer.from('admin:test-secret').toString('base64')
const json = (method, path, body) => fetch(base + path, {
  method, headers: { 'content-type': 'application/json', authorization: AUTH }, body: body === undefined ? undefined : JSON.stringify(body),
})

test('API : cycle complet d\'une carte', async () => {
  let r = await json('POST', '/api/cards', { organization: 'Acme', holderName: 'Ama', points: 3 })
  assert.equal(r.status, 201)
  const card = await r.json()
  assert.match(card.id, /^[0-9a-f-]{36}$/)

  r = await fetch(`${base}/api/cards`, { headers: { authorization: AUTH } })
  assert.ok((await r.json()).some(c => c.id === card.id))

  r = await fetch(`${base}/api/cards/${card.id}`)
  assert.equal((await r.json()).organization, 'Acme')

  r = await fetch(`${base}/api/cards/${card.id}/apple.pkpass`)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'application/vnd.apple.pkpass')
  assert.match(r.headers.get('content-disposition'), /attachment; filename=".+\.pkpass"/)
  assert.ok(['true', 'false'].includes(r.headers.get('x-pass-signed')))
  const zip = Buffer.from(await r.arrayBuffer())
  assert.equal(zip.subarray(0, 2).toString(), 'PK')

  r = await fetch(`${base}/api/cards/${card.id}/google`)
  assert.equal(r.status, 200)
  const g = await r.json()
  assert.ok(g.demo === true || g.url.startsWith('https://pay.google.com/gp/v/save/'))

  r = await fetch(`${base}/api/cards/${card.id}/google-logo.png`)
  assert.equal(r.headers.get('content-type'), 'image/png')

  r = await json('PUT', `/api/cards/${card.id}`, { organization: 'Acme 2' })
  assert.equal(r.status, 200)
  const upd = await r.json()
  assert.equal(upd.id, card.id)
  assert.equal(upd.createdAt, card.createdAt)

  r = await fetch(`${base}/api/cards/${card.id}`, { method: 'DELETE', headers: { authorization: AUTH } })
  assert.equal(r.status, 204)
  r = await fetch(`${base}/api/cards/${card.id}`)
  assert.equal(r.status, 404)
})

test('API : erreurs 400 et 404', async () => {
  let r = await json('POST', '/api/cards', { holderName: 'sans entreprise' })
  assert.equal(r.status, 400)
  assert.match((await r.json()).error, /entreprise/)

  r = await fetch(`${base}/api/cards`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: AUTH }, body: '{pas du json' })
  assert.equal(r.status, 400)

  r = await fetch(`${base}/api/cards/00000000-0000-0000-0000-000000000000`)
  assert.equal(r.status, 404)
  r = await fetch(`${base}/api/cards/00000000-0000-0000-0000-000000000000/apple.pkpass`)
  assert.equal(r.status, 404)
  r = await fetch(`${base}/api/cards/pas-un-uuid`, { headers: { authorization: AUTH } })
  assert.equal(r.status, 400)
  r = await fetch(`${base}/api/inconnu`, { headers: { authorization: AUTH } })
  assert.equal(r.status, 404)
})

test('API : status et demo', async () => {
  const s = await (await fetch(`${base}/api/status`, { headers: { authorization: AUTH } })).json()
  assert.equal(typeof s.apple, 'boolean')
  assert.equal(typeof s.google, 'boolean')
  const d = await (await fetch(`${base}/api/demo`, { headers: { authorization: AUTH } })).json()
  assert.equal(d.organization, 'Dreamspace')
})

test('API : un client ne peut pas avoir deux cartes dans la même entreprise', async () => {
  let r = await json('POST', '/api/cards', { organization: 'Boulangerie Ama', memberId: 'BA-42', holderName: 'Kofi' })
  assert.equal(r.status, 201)
  const first = await r.json()
  // même entreprise (casse différente) + même numéro → refusé, avec l'id de la carte existante
  r = await json('POST', '/api/cards', { organization: 'boulangerie ama ', memberId: 'ba-42' })
  assert.equal(r.status, 409)
  const err = await r.json()
  assert.equal(err.existingId, first.id)
  assert.match(err.error, /déjà une carte/)
  // même numéro dans une autre entreprise → accepté
  r = await json('POST', '/api/cards', { organization: 'Pharmacie', memberId: 'BA-42' })
  assert.equal(r.status, 201)
  // modifier la carte elle-même reste possible
  r = await json('PUT', `/api/cards/${first.id}`, { organization: 'Boulangerie Ama', memberId: 'BA-42', points: 10 })
  assert.equal(r.status, 200)
})


test('Mot de passe : éditeur et API commerçant protégés, pages clients publiques', async () => {
  let r = await fetch(`${base}/`)
  assert.equal(r.status, 401)
  r = await fetch(`${base}/api/cards`)
  assert.equal(r.status, 401)
  r = await fetch(`${base}/api/cards`, { headers: { authorization: 'Basic ' + Buffer.from('admin:faux').toString('base64') } })
  assert.equal(r.status, 401)
  r = await fetch(`${base}/`, { headers: { authorization: AUTH } })
  assert.equal(r.status, 200)
  // carte créée par le commerçant, lue par le client sans mot de passe
  const card = await (await json('POST', '/api/cards', { organization: 'Public', memberId: 'P-1' })).json()
  assert.equal((await fetch(`${base}/api/cards/${card.id}`)).status, 200)
  assert.equal((await fetch(`${base}/c/${card.id}`)).status, 200)
  assert.equal((await fetch(`${base}/api/push/key`)).status, 200)
  // mais pas modifiable sans mot de passe
  r = await fetch(`${base}/api/cards/${card.id}`, { method: 'DELETE' })
  assert.equal(r.status, 401)
})
