import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { renderPassImages, renderGoogleLogo } from '../src/assets.js'
import { normalizeCard } from '../src/model.js'

const EXPECTED = {
  'icon.png': [29, 29], 'icon@2x.png': [58, 58], 'icon@3x.png': [87, 87],
  'logo.png': [160, 50], 'logo@2x.png': [320, 100], 'logo@3x.png': [480, 150],
}
const size = async buf => { const m = await sharp(buf).metadata(); return [m.format, m.width, m.height] }

// Petit PNG 300x100 utilisé comme logo importé
const uploadedLogo = async () => 'data:image/png;base64,' + (await sharp({ create: { width: 300, height: 100, channels: 4, background: '#ff0000' } }).png().toBuffer()).toString('base64')

for (const withLogo of [false, true]) {
  test(`renderPassImages : tailles exactes (${withLogo ? 'logo importé' : 'logo généré'})`, async () => {
    const card = normalizeCard({ organization: 'Ça & <Co>', logoPng: withLogo ? await uploadedLogo() : undefined })
    const imgs = await renderPassImages(card)
    assert.deepEqual(Object.keys(imgs).sort(), Object.keys(EXPECTED).sort())
    for (const [name, [w, h]] of Object.entries(EXPECTED)) assert.deepEqual(await size(imgs[name]), ['png', w, h], name)
  })

  test(`renderGoogleLogo : 660x660 (${withLogo ? 'logo importé' : 'logo généré'})`, async () => {
    const card = normalizeCard({ organization: 'Acme', logoPng: withLogo ? await uploadedLogo() : undefined })
    assert.deepEqual(await size(await renderGoogleLogo(card)), ['png', 660, 660])
  })
}
