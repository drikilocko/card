// Stockage persistant minimal : un fichier JSON (tableau de cartes).
// Écritures atomiques (fichier temporaire puis rename) et sérialisées via une file de promesses.
import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
let filePath = null // résolu au premier usage (laisse le temps à dotenv de charger DATA_FILE)
let queue = Promise.resolve()

const getPath = () => (filePath ??= resolve(ROOT, process.env.DATA_FILE || 'data/cards.json'))

/** Enchaîne une opération après les précédentes ; une erreur ne bloque pas la file. */
function enqueue(fn) {
  const run = queue.then(fn)
  queue = run.catch(() => {})
  return run
}

async function readAll() {
  try {
    const data = JSON.parse(await readFile(getPath(), 'utf8'))
    return Array.isArray(data) ? data : []
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}

async function writeAll(cards) {
  const path = getPath()
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(cards, null, 2))
  // Windows : rename peut échouer brièvement (EPERM/EBUSY) si le fichier est lu ailleurs
  for (let i = 0; ; i++) {
    try { return await rename(tmp, path) } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await unlink(tmp).catch(() => {}); throw e }
      await new Promise(r => setTimeout(r, 20 * (i + 1)))
    }
  }
}

const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))

/** Toutes les cartes, les plus récentes d'abord. */
export const listCards = () => enqueue(async () => (await readAll()).sort(byNewest))

/** Une carte par id, ou null. */
export const getCard = id => enqueue(async () => (await readAll()).find(c => c.id === id) ?? null)

/** Insère ou remplace (par id) puis renvoie la carte. */
export const saveCard = card => enqueue(async () => {
  if (!card?.id) throw new Error('Carte sans id.')
  const cards = await readAll()
  const i = cards.findIndex(c => c.id === card.id)
  if (i >= 0) cards[i] = card; else cards.push(card)
  await writeAll(cards)
  return card
})

/** Supprime par id ; true si une carte a été supprimée. */
export const deleteCard = id => enqueue(async () => {
  const cards = await readAll()
  const rest = cards.filter(c => c.id !== id)
  if (rest.length === cards.length) return false
  await writeAll(rest)
  return true
})

/** Tests : pointe le store vers un autre fichier (null = revenir à DATA_FILE / défaut). */
export function _resetForTests(path = null) {
  filePath = path ? resolve(path) : null
}
