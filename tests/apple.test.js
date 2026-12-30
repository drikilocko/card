import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { buildPkpass } from '../src/apple/pass.js'
import { loadAppleCredentials } from '../src/apple/sign.js'
import { normalizeCard } from '../src/model.js'
import { makeTestAppleCerts } from './helpers.js'

const baseCfg = { passTypeIdentifier: 'pass.test', teamIdentifier: 'ABCDE12345' }
const card = normalizeCard({
  organization: 'Acme', holderName: 'Ama', memberId: 'M-1', points: 10, expires: '2030-01-31',
  fields: [{ label: 'Niveau', value: 'Or' }],
})
const IMAGES = ['icon.png', 'icon@2x.png', 'icon@3x.png', 'logo.png', 'logo@2x.png', 'logo@3x.png']
const sha1 = b => createHash('sha1').update(b).digest('hex')

async function unzip(buffer) {
  const zip = await JSZip.loadAsync(buffer)
  const out = {}
  for (const name of Object.keys(zip.files)) out[name] = await zip.file(name).async('nodebuffer')
  return out
}

test('pkpass non signé : contenu, manifest SHA-1, pass.json', async () => {
  const { buffer, signed, files } = await buildPkpass(card, baseCfg)
  assert.equal(signed, false)
  assert.ok(!files.includes('signature'))
  const z = await unzip(buffer)
  for (const f of ['pass.json', 'manifest.json', ...IMAGES]) assert.ok(z[f], `${f} manquant`)
  assert.equal(z.signature, undefined)

  const manifest = JSON.parse(z['manifest.json'])
  const listed = Object.keys(z).filter(n => n !== 'manifest.json' && n !== 'signature').sort()
  assert.deepEqual(Object.keys(manifest).sort(), listed)
  for (const [name, hash] of Object.entries(manifest)) assert.equal(hash, sha1(z[name]), name)

  const pass = JSON.parse(z['pass.json'])
  for (const k of ['formatVersion', 'passTypeIdentifier', 'teamIdentifier', 'serialNumber', 'organizationName', 'description'])
    assert.ok(pass[k] !== undefined && pass[k] !== '', `clé ${k}`)
  assert.equal(pass.formatVersion, 1)
  assert.equal(pass.passTypeIdentifier, 'pass.test')
  assert.equal(pass.serialNumber, card.id)
  assert.ok(pass.storeCard, 'style storeCard pour loyalty')
  assert.equal(pass.barcodes[0].format, 'PKBarcodeFormatQR')
  assert.match(pass.backgroundColor, /^rgb\(\d+, \d+, \d+\)$/)
  const keys = Object.values(pass.storeCard).flat().map(f => f.key)
  assert.equal(new Set(keys).size, keys.length, 'clés de champs uniques')
})

test('loadAppleCredentials : null sans certificats, erreur si clé ne correspond pas', () => {
  assert.equal(loadAppleCredentials(baseCfg), null)
  const a = makeTestAppleCerts(), b = makeTestAppleCerts()
  assert.throws(() => loadAppleCredentials({ ...a, keyPem: b.keyPem }), /ne correspond pas/)
})

const hasOpenssl = spawnSync('openssl', ['version']).status === 0

test('pkpass signé avec certificats de test : signature CMS vérifiable', async t => {
  const certs = makeTestAppleCerts()
  const { buffer, signed, files } = await buildPkpass(card, { ...baseCfg, ...certs })
  assert.equal(signed, true)
  assert.ok(files.includes('signature'))
  const z = await unzip(buffer)
  assert.ok(z.signature?.length > 0)

  if (!hasOpenssl) return t.skip('openssl absent du PATH')
  const dir = mkdtempSync(join(tmpdir(), 'pkpass-'))
  try {
    writeFileSync(join(dir, 'signature'), z.signature)
    writeFileSync(join(dir, 'manifest.json'), z['manifest.json'])
    execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-binary', '-noverify',
      '-in', join(dir, 'signature'), '-content', join(dir, 'manifest.json'), '-out', join(dir, 'out.txt')], { stdio: 'pipe' })
    // Altération du manifest : la vérification doit échouer
    writeFileSync(join(dir, 'manifest.json'), Buffer.concat([z['manifest.json'], Buffer.from(' ')]))
    assert.throws(() => execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-binary', '-noverify',
      '-in', join(dir, 'signature'), '-content', join(dir, 'manifest.json'), '-out', join(dir, 'out2.txt')], { stdio: 'pipe' }))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
