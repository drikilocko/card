import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listCards, getCard, saveCard, deleteCard, _resetForTests } from '../src/store.js'
import { normalizeCard } from '../src/model.js'

const dir = mkdtempSync(join(tmpdir(), 'store-'))
const file = join(dir, 'sub', 'cards.json')
_resetForTests(file)
after(() => { _resetForTests(); rmSync(dir, { recursive: true, force: true }) })

test('store : CRUD de base', async () => {
  assert.deepEqual(await listCards(), [])
  const c = normalizeCard({ organization: 'A' })
  await saveCard(c)
  assert.deepEqual(await getCard(c.id), c)
  await saveCard({ ...c, holderName: 'Z' })
  assert.equal((await listCards()).length, 1)
  assert.equal((await getCard(c.id)).holderName, 'Z')
  assert.equal(await deleteCard(c.id), true)
  assert.equal(await deleteCard(c.id), false)
  assert.equal(await getCard(c.id), null)
  await assert.rejects(saveCard({}), /sans id/)
})

test('store : 50 écritures concurrentes sans perte', async () => {
  const cards = Array.from({ length: 50 }, (_, i) => normalizeCard({ organization: `Org${i}`, createdAt: new Date(2026, 0, 1, 0, 0, i).toISOString() }))
  await Promise.all(cards.map(c => saveCard(c)))
  const all = await listCards()
  assert.equal(all.length, 50)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 50)
  assert.equal(all[0].organization, 'Org49', 'tri du plus récent au plus ancien')
  // suppressions + écritures mélangées
  await Promise.all([...cards.slice(0, 25).map(c => deleteCard(c.id)), ...cards.slice(25).map(c => saveCard({ ...c, points: 1 }))])
  const rest = await listCards()
  assert.equal(rest.length, 25)
  assert.ok(rest.every(c => c.points === 1))
  assert.deepEqual(readdirSync(join(dir, 'sub')).filter(f => f.endsWith('.tmp')), [], 'aucun fichier temporaire restant')
})
