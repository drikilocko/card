// Mise en ligne : préfixe BASE_PATH (/cartes), balise app-base, adresses publiques,
// bienvenue à la demande (POST /api/cards/:id/welcome-check) avec un FAUX WalletWallet local.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Faux WalletWallet (jamais d'appel à la vraie API)
const ww = { registeredAt: null, googleSaved: false, gets: 0, puts: 0 }
const fake = createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (req.method === 'GET' && req.url.startsWith('/api/passes?')) return send(200, { passes: [] })
  const m = req.url.match(/^\/api\/passes\/([^/?]+)$/)
  if (m && req.method === 'GET') { ww.gets++; return send(200, { serialNumber: m[1], devices: ww.registeredAt ? [{ registeredAt: ww.registeredAt }] : [], googleSaved: ww.googleSaved }) }
  if (m && req.method === 'PUT') { ww.puts++; req.resume(); return req.on('end', () => send(200, { serialNumber: m[1], notifiedDevices: 1 })) }
  send(404, { error: 'not found' })
})
await new Promise(r => fake.listen(0, '127.0.0.1', r))

const dir = mkdtempSync(join(tmpdir(), 'deploy-'))
Object.assign(process.env, {
  BASE_PATH: '/cartes/',
  PUBLIC_URL: 'https://www.dreamyyspace.com',
  DATA_FILE: join(dir, 'cards.json'),
  PUSH_FILE: join(dir, 'push.json'),
  VAPID_FILE: join(dir, 'vapid.json'),
  WALLETWALLET_FILE: join(dir, 'walletwallet.json'),
  WELCOMED_FILE: join(dir, 'welcomed.json'),
  WALLETWALLET_API_KEY: 'ww_test_faux',
  WALLETWALLET_BASE_URL: `http://127.0.0.1:${fake.address().port}`,
  ADMIN_PASSWORD: 'test-secret',
})
delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.KV_REST_API_URL; delete process.env.CRON_SECRET
const { app } = await import('../src/app.js')
const { config, normalizeBasePath } = await import('../src/config.js')
const { saveCard } = await import('../src/store.js')
const { normalizeCard } = await import('../src/model.js')
const { _resetWelcomeForTests } = await import('../src/walletwallet.js')

const AUTH = { authorization: 'Basic ' + Buffer.from('admin:test-secret').toString('base64') }
let server, base, card, other
before(async () => {
  card = await saveCard(normalizeCard({ organization: 'Café Test', holderName: 'Ama' }))
  other = await saveCard(normalizeCard({ organization: 'Autre', holderName: 'Kofi' }))
  writeFileSync(process.env.WALLETWALLET_FILE, JSON.stringify({ [card.id]: { serial: 'SERIAL-1', message: 'x' } }))
  server = app.listen(0)
  await new Promise(r => server.once('listening', r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  await new Promise(r => server.close(r))
  await new Promise(r => fake.close(r))
  rmSync(dir, { recursive: true, force: true })
})

const metaOf = html => html.match(/<meta name="app-base" content="([^"]*)">/)?.[1]

test('config : préfixe normalisé et adresse publique', () => {
  assert.equal(config.basePath, '/cartes')
  assert.equal(config.publicBase, 'https://www.dreamyyspace.com/cartes')
  assert.equal(normalizeBasePath(''), '')
  assert.equal(normalizeBasePath('/'), '')
  assert.equal(normalizeBasePath('cartes//'), '/cartes')
  assert.equal(normalizeBasePath('//a//b/'), '/a/b')
  assert.throws(() => normalizeBasePath('C:/Program Files/Git/cartes'), /BASE_PATH invalide/)
})

test('pages HTML : balise app-base selon le préfixe de la requête, liens préfixés', async () => {
  let r = await fetch(`${base}/cartes/`)
  assert.equal(r.status, 401, 'éditeur protégé aussi sous le préfixe')
  r = await fetch(`${base}/cartes/`, { headers: AUTH })
  assert.equal(r.status, 200)
  let html = await r.text()
  assert.equal(metaOf(html), '/cartes')
  assert.match(html, /href="\/cartes\/app\.css"/)
  assert.match(html, /src="\/cartes\/app\.js"/)
  assert.doesNotMatch(html, /(src|href)="\/(?!cartes\/|\/)/, 'aucun lien absolu sans préfixe')

  // visite directe (URL Vercel) : sans préfixe
  html = await (await fetch(`${base}/`, { headers: AUTH })).text()
  assert.equal(metaOf(html), '')
  assert.match(html, /href="\/app\.css"/)

  for (const path of [`/cartes/c/${card.id}`, `/cartes/espace/${card.id}`, '/cartes/add.html']) {
    r = await fetch(base + path)
    assert.equal(r.status, 200, path)
    assert.match(r.headers.get('content-type'), /text\/html/)
    assert.equal(metaOf(await r.text()), '/cartes', path)
  }
  assert.equal(metaOf(await (await fetch(`${base}/c/${card.id}`)).text()), '')
})

test('fichiers statiques et API sous /cartes et sans préfixe', async () => {
  const types = { '/app.css': /text\/css/, '/sw.js': /javascript/, '/icons/icon-192.png': /image\/png/ }
  for (const [p, re] of Object.entries(types)) {
    for (const pre of ['/cartes', '']) {
      const r = await fetch(base + pre + p)
      assert.equal(r.status, 200, pre + p)
      assert.match(r.headers.get('content-type'), re, pre + p)
    }
  }
  let r = await fetch(`${base}/cartes/manifest.webmanifest`)
  assert.match(r.headers.get('content-type'), /application\/manifest\+json/)
  let m = await r.json()
  assert.equal(m.start_url, '/cartes/')
  assert.ok(m.icons.every(i => i.src.startsWith('/cartes/icons/')))
  m = await (await fetch(`${base}/cartes/espace/${card.id}/manifest.webmanifest`)).json()
  assert.equal(m.start_url, `/cartes/espace/${card.id}`)
  assert.equal(m.scope, '/cartes/')
  m = await (await fetch(`${base}/espace/${card.id}/manifest.webmanifest`)).json()
  assert.equal(m.start_url, `/espace/${card.id}`)

  r = await fetch(`${base}/cartes/api/cards/${card.id}`)
  assert.equal((await r.json()).organization, 'Café Test')
  r = await fetch(`${base}/cartes/api/status`, { headers: AUTH })
  const s = await r.json()
  assert.equal(s.publicUrl, 'https://www.dreamyyspace.com/cartes')
  assert.equal(s.basePath, '/cartes')
  r = await fetch(`${base}/cartes/api/inconnue`, { headers: AUTH })
  assert.equal(r.status, 404)
  assert.equal((await r.json()).error, 'Route introuvable.')
  r = await fetch(`${base}/cartes/c/${card.id}/qr.svg`)
  assert.match(r.headers.get('content-type'), /image\/svg\+xml/)
})

const check = (id, pre = '/cartes') => fetch(`${base}${pre}/api/cards/${id}/welcome-check`, { method: 'POST' })

test('welcome-check : attend l\'installation, envoie une seule fois, limité par carte', async () => {
  // carte jamais générée chez WalletWallet
  let r = await check(other.id)
  assert.equal(r.status, 200, 'route publique (sans mot de passe)')
  assert.deepEqual(await r.json(), { done: false, devices: 0 })
  assert.equal((await check('pas-un-uuid')).status, 401, 'hors routes publiques : mot de passe')

  // pas encore installée
  r = await check(card.id)
  assert.deepEqual(await r.json(), { done: false, devices: 0 })
  assert.equal(ww.gets, 1)
  // second appel immédiat : réponse en cache, pas de nouvel appel WalletWallet
  await check(card.id)
  assert.equal(ww.gets, 1)

  // iPhone inscrit il y a 3 s : on laisse finir l'inscription (15 s)
  _resetWelcomeForTests()
  ww.registeredAt = new Date(Date.now() - 3_000).toISOString()
  assert.deepEqual(await (await check(card.id, '')).json(), { done: false, devices: 1, waiting: true })
  assert.equal(ww.puts, 0)

  // inscription terminée : bienvenue envoyée
  _resetWelcomeForTests()
  ww.registeredAt = new Date(Date.now() - 60_000).toISOString()
  assert.deepEqual(await (await check(card.id)).json(), { done: true, devices: 1 })
  assert.equal(ww.puts, 1)
  const welcomed = JSON.parse(readFileSync(process.env.WELCOMED_FILE, 'utf8'))
  assert.equal(welcomed['SERIAL-1'].devices, 1)

  // déjà accueillie : plus jamais d'envoi ni d'appel
  _resetWelcomeForTests()
  const gets = ww.gets
  assert.deepEqual(await (await check(card.id)).json(), { done: true, devices: 1 })
  assert.equal(ww.puts, 1)
  assert.equal(ww.gets, gets)
})

test('cron bienvenue : désactivé sans CRON_SECRET, sinon protégé par le secret', async () => {
  assert.equal((await fetch(`${base}/cartes/api/cron/welcome`)).status, 404)
  process.env.CRON_SECRET = 'cron-s3cret'
  try {
    assert.equal((await fetch(`${base}/cartes/api/cron/welcome`, { headers: { authorization: 'Bearer faux' } })).status, 401)
    const r = await fetch(`${base}/api/cron/welcome`, { headers: { authorization: 'Bearer cron-s3cret' } })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { checked: 0, sent: 0 })
  } finally { delete process.env.CRON_SECRET }
})
