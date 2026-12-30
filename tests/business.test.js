import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'business-'))
process.env.DATA_FILE = join(dir, 'cards.json')
process.env.WALLETWALLET_API_KEY = ''   // jamais d'appel réel à WalletWallet pendant les tests
const { default: express } = await import('express')
const { businessRouter } = await import('../src/routes/business.js')
const { _resetForTests, saveCard, getCard } = await import('../src/store.js')
const { normalizeCard } = await import('../src/model.js')
_resetForTests(process.env.DATA_FILE)

const app = express()
app.use(businessRouter)
app.use((err, req, res, next) => res.status(Number(err.status) || 500).json({ error: err.message }))

let server, base, card
before(async () => {
  card = await saveCard(normalizeCard({ organization: 'Acme', holderName: 'Ama', points: 10 }))
  server = app.listen(0)
  await new Promise(r => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  await new Promise(r => server.close(r))
  _resetForTests()
  rmSync(dir, { recursive: true, force: true })
})

const points = (id, body) => fetch(`${base}/api/cards/${id}/points`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})

test('points : ajout et retrait, solde enregistré', async () => {
  let r = await points(card.id, { delta: 5 })
  assert.equal(r.status, 200)
  let data = await r.json()
  assert.equal(data.card.points, 15)
  assert.equal(data.wallet, null)
  r = await points(card.id, { delta: -15 })
  assert.equal((await r.json()).card.points, 0)
  assert.equal((await getCard(card.id)).points, 0)
})

test('points : le solde ne devient jamais négatif', async () => {
  const r = await points(card.id, { delta: -1 })
  assert.equal(r.status, 400)
  assert.match((await r.json()).error, /Solde insuffisant/)
  assert.equal((await getCard(card.id)).points, 0)
})

test('points : variation invalide → 400', async () => {
  for (const delta of [0, 1.5, '3', null, 100001, -100001, undefined]) {
    const r = await points(card.id, { delta })
    assert.equal(r.status, 400, `delta=${delta}`)
    assert.ok((await r.json()).error)
  }
})

test('points : carte sans points → part de 0', async () => {
  const c = await saveCard(normalizeCard({ organization: 'Sans points', memberId: 'X1' }))
  const r = await points(c.id, { delta: 3 })
  assert.equal((await r.json()).card.points, 3)
})

test('points : clics rapides simultanés tous comptés', async () => {
  const c = await saveCard(normalizeCard({ organization: 'Rapide', memberId: 'R1', points: 0 }))
  await Promise.all(Array.from({ length: 5 }, () => points(c.id, { delta: 1 })))
  assert.equal((await getCard(c.id)).points, 5)
})

test('identifiant invalide → 400, carte inconnue → 404', async () => {
  let r = await points('pas-un-uuid', { delta: 1 })
  assert.equal(r.status, 400)
  r = await points('00000000-0000-4000-8000-000000000000', { delta: 1 })
  assert.equal(r.status, 404)
  assert.equal((await r.json()).error, 'Carte introuvable.')
  r = await fetch(`${base}/api/cards/00000000-0000-4000-8000-000000000000/wallet-status`)
  assert.equal(r.status, 404)
  r = await fetch(`${base}/api/cards/abc/wallet-status`)
  assert.equal(r.status, 400)
})

test('wallet-status sans clé WalletWallet → generated:false', async () => {
  const r = await fetch(`${base}/api/cards/${card.id}/wallet-status`)
  assert.equal(r.status, 200)
  const s = await r.json()
  assert.equal(s.generated, false)
  assert.equal(s.appleDevices, 0)
  assert.equal(s.googleSaved, false)
  assert.equal(s.lastSeen, null)
  assert.equal(typeof s.pushSubscribers, 'number')
})
