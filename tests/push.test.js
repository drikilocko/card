// Alertes Web Push : stockage des abonnements, envoi (simulé) et validation des routes.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'

const dir = mkdtempSync(join(tmpdir(), 'push-'))
process.env.DATA_FILE = join(dir, 'cards.json')
process.env.PUSH_FILE = join(dir, 'push.json')
process.env.VAPID_FILE = join(dir, 'vapid.json')
process.env.WALLETWALLET_API_KEY = ''
delete process.env.VAPID_PUBLIC_KEY
delete process.env.VAPID_PRIVATE_KEY

const push = await import('../src/push.js')
const { pushRouter } = await import('../src/routes/push.js')
const { saveCard, _resetForTests } = await import('../src/store.js')
const { normalizeCard } = await import('../src/model.js')
_resetForTests(process.env.DATA_FILE)

// Faux abonnement au format du navigateur
const sub = n => ({ endpoint: `https://fcm.googleapis.com/fcm/send/abc${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } })

let server, base, card
before(async () => {
  card = await saveCard(normalizeCard({ organization: 'Boulangerie', holderName: 'Kofi', colors: { background: '#123456' } }))
  const app = express()
  app.use(pushRouter)
  server = app.listen(0)
  await new Promise(r => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  await new Promise(r => server.close(r))
  push._setSenderForTests(null)
  _resetForTests()
  rmSync(dir, { recursive: true, force: true })
})

const post = (path, body, raw) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body),
})

test('VAPID : clés générées une fois puis relues', () => {
  const k = push.getVapidPublicKey()
  assert.match(k, /^[A-Za-z0-9_-]{80,}$/)
  assert.ok(existsSync(process.env.VAPID_FILE))
  push._resetVapidForTests()
  assert.equal(push.getVapidPublicKey(), k)
})

test('stockage : ajout, dédoublonnage par endpoint, retrait', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  assert.equal(await push.countSubscribers(id), 0)
  assert.equal(await push.addSubscription(id, sub(1)), 1)
  assert.equal(await push.addSubscription(id, sub(1)), 1) // même endpoint → pas de doublon
  assert.equal(await push.addSubscription(id, sub(2)), 2)
  assert.equal(await push.countSubscribers(id), 2)
  const saved = JSON.parse(readFileSync(process.env.PUSH_FILE, 'utf8'))
  assert.deepEqual(Object.keys(saved[id][0]).sort(), ['createdAt', 'endpoint', 'keys'])
  assert.equal(await push.removeSubscription(id, sub(1).endpoint), 1)
  assert.equal(await push.removeAllSubscriptions(id), 1)
  assert.equal(await push.countSubscribers(id), 0)
})

test('envoi : compte les envois et supprime les abonnements expirés (404/410)', async () => {
  const id = '00000000-0000-4000-8000-000000000002'
  for (const n of [1, 2, 3, 4]) await push.addSubscription(id, sub(n))
  const calls = []
  push._setSenderForTests(async (s, payload, opts) => {
    calls.push({ s, payload: JSON.parse(payload), opts })
    if (s.endpoint.endsWith('2')) throw Object.assign(new Error('gone'), { statusCode: 410 })
    if (s.endpoint.endsWith('3')) throw Object.assign(new Error('not found'), { statusCode: 404 })
    if (s.endpoint.endsWith('4')) throw Object.assign(new Error('boom'), { statusCode: 500 })
  })
  const r = await push.sendPushToCard(id, { title: 'Promo', body: '-20 % ce soir' })
  assert.deepEqual(r, { sent: 1, failed: 1, removed: 2 })
  assert.equal(calls[0].payload.title, 'Promo')
  assert.equal(calls[0].payload.url, `/espace/${id}`)
  assert.ok(calls[0].opts.vapidDetails.privateKey)
  assert.equal(await push.countSubscribers(id), 2)
  assert.deepEqual(await push.sendPushToCard('00000000-0000-4000-8000-00000000ffff', { body: 'x' }), { sent: 0, failed: 0, removed: 0 })
})

test('GET /espace/:id : page si la carte existe, sinon 400/404 JSON', async () => {
  let r = await fetch(`${base}/espace/${card.id}`)
  assert.equal(r.status, 200)
  assert.match(await r.text(), /Activer les alertes/)
  r = await fetch(`${base}/espace/pas-un-uuid`)
  assert.equal(r.status, 400)
  r = await fetch(`${base}/espace/00000000-0000-4000-8000-000000000000`)
  assert.equal(r.status, 404)
  assert.equal((await r.json()).error, 'Carte introuvable.')
})

test('manifeste par carte : start_url et couleurs de la carte', async () => {
  const r = await fetch(`${base}/espace/${card.id}/manifest.webmanifest`)
  assert.equal(r.status, 200)
  const m = await r.json()
  assert.equal(m.start_url, `/espace/${card.id}`)
  assert.equal(m.name, 'Boulangerie')
  assert.equal(m.display, 'standalone')
  assert.equal(m.theme_color, '#123456')
  assert.ok(m.icons.some(i => i.src === '/icons/icon-192.png') && m.icons.some(i => i.src === '/icons/icon-512.png'))
})

test('GET /api/push/key', async () => {
  const r = await fetch(`${base}/api/push/key`)
  assert.equal((await r.json()).publicKey, push.getVapidPublicKey())
})

test('abonnement : validation puis 201 { subscribers }', async () => {
  const url = `/api/cards/${card.id}/push/subscribe`
  const bad = [
    {},
    { endpoint: 'http://exemple.com/x', keys: sub(1).keys },
    { endpoint: 'pas une url', keys: sub(1).keys },
    { endpoint: sub(1).endpoint },
    { endpoint: sub(1).endpoint, keys: { p256dh: 'court', auth: 'a'.repeat(22) } },
    { endpoint: sub(1).endpoint, keys: { p256dh: 'B'.repeat(87), auth: '<script>' } },
    { endpoint: 'https://x.com/' + 'a'.repeat(2000), keys: sub(1).keys },
  ]
  for (const b of bad) assert.equal((await post(url, b)).status, 400, JSON.stringify(b).slice(0, 80))
  assert.equal((await post(url, null, '{pas du json')).status, 400)
  assert.equal((await post(url, null, JSON.stringify({ ...sub(1), pad: 'x'.repeat(10_000) }))).status, 413)
  assert.equal((await post('/api/cards/00000000-0000-4000-8000-000000000000/push/subscribe', sub(1))).status, 404)

  let r = await post(url, sub(1))
  assert.equal(r.status, 201)
  assert.deepEqual(await r.json(), { subscribers: 1 })
  r = await post(url, sub(1))
  assert.deepEqual(await r.json(), { subscribers: 1 })
  r = await post(url, sub(2))
  assert.deepEqual(await r.json(), { subscribers: 2 })
  assert.equal(await push.countSubscribers(card.id), 2)

  r = await post(`/api/cards/${card.id}/push/unsubscribe`, {})
  assert.equal(r.status, 400)
  r = await post(`/api/cards/${card.id}/push/unsubscribe`, { endpoint: sub(1).endpoint })
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { subscribers: 1 })
})
