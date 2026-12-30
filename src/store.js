// Stockage des cartes via src/kv.js : table « cards » (une entrée par id de carte).
// En local : data/cards.json (tableau de cartes, écritures atomiques et sérialisées).
// En ligne : hash Redis « wc:cards » (chaque carte écrite indépendamment des autres).
import { resolve } from 'node:path'
import { kv, createFileKv } from './kv.js'

const KEY = 'cards'
let testKv = null // _resetForTests(path) : fichier imposé
const db = () => testKv || kv

const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))

/** Toutes les cartes, les plus récentes d'abord. */
export const listCards = async () => Object.values(await db().hgetall(KEY)).filter(c => c?.id).sort(byNewest)

/** Une carte par id, ou null. */
export const getCard = async id => (typeof id === 'string' && id ? await db().hget(KEY, id) : null) ?? null

/** Insère ou remplace (par id) puis renvoie la carte. */
export async function saveCard(card) {
  if (!card?.id) throw new Error('Carte sans id.')
  await db().hset(KEY, card.id, card)
  return card
}

/** Supprime par id ; true si une carte a été supprimée. */
export const deleteCard = id => db().hdel(KEY, id)

/** Tests : pointe le store vers un autre fichier (null = revenir à DATA_FILE / défaut). */
export function _resetForTests(path = null) {
  const file = path ? resolve(path) : null
  testKv = file ? createFileKv({ resolveFile: () => ({ path: file, shape: 'array' }) }) : null
}
