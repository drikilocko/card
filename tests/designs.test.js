import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const dir = mkdtempSync(join(tmpdir(), 'designs-'))
process.env.DATA_FILE = join(dir, 'cards.json')
process.env.WALLETWALLET_API_KEY = ''   // jamais d'appel réel à WalletWallet pendant les tests
process.env.ADMIN_PASSWORD = 'test-secret'
const { app } = await import('../server.js')
const { _resetForTests } = await import('../src/store.js')
const { DESIGN_IDS, DESIGN_KINDS, renderDesign, listDesigns, applePassImages, designDataUri, paletteFor } = await import('../src/designs.js')
const { normalizeCard } = await import('../src/model.js')
const { toWalletWallet } = await import('../src/walletwallet.js')
const { buildGenericObject } = await import('../src/google/wallet.js')
const { buildPkpass } = await import('../src/apple/pass.js')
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
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

test('designs disponibles : none et halo', () => {
  for (const id of ['none', 'halo']) assert.ok(DESIGN_IDS.includes(id), id)
  const list = listDesigns()
  assert.deepEqual(list.find(d => d.id === 'none').placements, [])
  assert.deepEqual(list.find(d => d.id === 'halo').placements, ['strip', 'poster'])
  for (const d of list) assert.ok(d.name.length > 0)
})

test('chaque design × format : PNG valide, bonne taille, moins de 1 Mo', { timeout: 180_000 }, async () => {
  for (const [colors, kinds] of [[{ background: '#0f1412', foreground: '#f5f3ef' }, Object.keys(DESIGN_KINDS)], [{ background: '#f4f4f2', foreground: '#18181b' }, ['strip']]]) {
    for (const id of DESIGN_IDS) for (const kind of kinds) {
      const [w, h] = DESIGN_KINDS[kind]
      const png = await renderDesign(id, kind, colors)
      assert.ok(png.subarray(0, 8).equals(PNG_SIG), `${id}/${kind} n'est pas un PNG`)
      assert.ok(png.length < 1_000_000, `${id}/${kind} pèse ${png.length} octets`)
      const m = await sharp(png).metadata()
      assert.equal(m.width, w, `${id}/${kind} largeur`)
      assert.equal(m.height, h, `${id}/${kind} hauteur`)
    }
  }
})

test('rendu déterministe et mis en cache', async () => {
  const a = await renderDesign('halo', 'strip', { background: '#123456', foreground: '#ffffff' })
  const b = await renderDesign('halo', 'strip', { background: '#123456', foreground: '#ffffff' })
  assert.equal(a, b)
  assert.throws(() => renderDesign('nope', 'strip'), e => e.status === 404)
  assert.throws(() => renderDesign('halo', 'giant'), e => e.status === 404)
  assert.equal(paletteFor('#000000', '#ffffff').length, 3)
})

test('normalizeCard : design par défaut et validation', () => {
  const c = normalizeCard({ organization: 'Acme' })
  assert.deepEqual(c.design, { id: 'none', placement: 'strip' })
  const d = normalizeCard({ organization: 'Acme', design: { id: 'halo', placement: 'poster' } })
  assert.deepEqual(d.design, { id: 'halo', placement: 'poster' })
  const e = normalizeCard({ organization: 'Acme', design: { id: '<script>', placement: 'side' } })
  assert.deepEqual(e.design, { id: 'none', placement: 'strip' })
  // ancienne carte sans design (déjà enregistrée) : toujours valide
  const old = normalizeCard({ organization: 'Acme', design: 'halo' })
  assert.equal(old.design.id, 'none')
})

test('WalletWallet : stripURL / backgroundURL en data URI, retirés en mode gratuit', async () => {
  const card = normalizeCard({ organization: 'Acme', design: { id: 'halo', placement: 'strip' } })
  const design = await designDataUri(card)
  assert.match(design.uri, /^data:image\/png;base64,/)
  const pro = toWalletWallet(card, 'Hello', { brand: true, design })
  assert.equal(pro.stripURL, design.uri)
  assert.equal(pro.backgroundURL, undefined)
  const free = toWalletWallet(card, 'Hello', { brand: false, design })
  assert.equal(free.stripURL, undefined)
  assert.equal(free.backgroundURL, undefined)
  const poster = normalizeCard({ organization: 'Acme', design: { id: 'halo', placement: 'poster' } })
  const pb = toWalletWallet(poster, 'Hello', { brand: true, design: await designDataUri(poster) })
  assert.match(pb.backgroundURL, /^data:image\/png;base64,/)
  assert.equal(pb.stripURL, undefined)
  assert.equal(await designDataUri(normalizeCard({ organization: 'Acme' })), null)
})

test('Apple (certificat propre) : strip.png dans le pass', async () => {
  const card = normalizeCard({ organization: 'Acme', design: { id: 'halo', placement: 'strip' } })
  const imgs = await applePassImages(card, 'storeCard')
  assert.equal((await sharp(imgs['strip.png']).metadata()).width, 375)
  assert.equal((await sharp(imgs['strip@2x.png']).metadata()).height, 246)
  const { files } = await buildPkpass(card, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' })
  assert.ok(files.includes('strip.png') && files.includes('strip@2x.png'))
  const plain = await buildPkpass(normalizeCard({ organization: 'Acme' }), { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' })
  assert.ok(!plain.files.includes('strip.png'))
})

test('Google : heroImage avec URL publique du design', () => {
  const card = normalizeCard({ organization: 'Acme', design: { id: 'halo', placement: 'strip' } })
  const obj = buildGenericObject(card, { issuerId: '1' }, 'https://exemple.fr')
  assert.match(obj.heroImage.sourceUri.uri, new RegExp(`^https://exemple\\.fr(/[\\w-]+)*/api/cards/${card.id}/design/strip\\.png$`))
  assert.equal(buildGenericObject(normalizeCard({ organization: 'Acme' }), { issuerId: '1' }, 'https://exemple.fr').heroImage, undefined)
})

test('routes : liste, images publiques, image d\'une carte', { timeout: 60_000 }, async () => {
  let r = await fetch(`${base}/api/designs`)   // publique : sans mot de passe
  assert.equal(r.status, 200)
  const list = await r.json()
  assert.ok(list.some(d => d.id === 'halo' && d.name && d.placements.includes('poster')))

  r = await fetch(`${base}/api/designs/halo/preview.png?bg=%23111111&fg=%23ffffff`)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'image/png')
  const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata()
  assert.deepEqual([m.width, m.height], DESIGN_KINDS.preview)

  r = await fetch(`${base}/api/designs/halo/preview.png?bg=red`)
  assert.equal(r.status, 400)
  r = await fetch(`${base}/api/designs/nope/strip.png`)
  assert.equal(r.status, 404)
  r = await fetch(`${base}/api/designs/halo/huge.png`, { headers: { authorization: AUTH } })
  assert.equal(r.status, 404)

  r = await fetch(`${base}/api/cards`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: AUTH },
    body: JSON.stringify({ organization: 'Acme Design', design: { id: 'halo', placement: 'poster' } }),
  })
  assert.equal(r.status, 201)
  const card = await r.json()
  assert.deepEqual(card.design, { id: 'halo', placement: 'poster' })

  r = await fetch(`${base}/api/cards/${card.id}/design/strip.png`)   // publique (Google la télécharge)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'image/png')
  r = await fetch(`${base}/api/cards/${card.id}/design/poster.png`)
  assert.deepEqual(Object.values((({ width, height }) => ({ width, height }))(await sharp(Buffer.from(await r.arrayBuffer())).metadata())), DESIGN_KINDS.poster)
  r = await fetch(`${base}/api/cards/00000000-0000-4000-8000-000000000000/design/strip.png`)
  assert.equal(r.status, 404)
  r = await fetch(`${base}/api/cards/abc/design/strip.png`, { headers: { authorization: AUTH } })
  assert.equal(r.status, 400)
})
