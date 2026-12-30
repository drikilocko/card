// Stockage clé → valeur JSON, avec deux moteurs interchangeables :
//  - Upstash Redis (REST, via fetch) quand UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//    (ou KV_REST_API_URL + KV_REST_API_TOKEN, noms donnés par Vercel) sont définis : en ligne ;
//  - sinon les fichiers JSON de data/ (développement local, comme avant).
//
// Deux familles d'opérations :
//  - valeur entière : get(key), set(key, value), del(key)
//  - « table » (hash Redis) : hget / hset / hsetnx / hdel / hgetall(key) — une entrée par carte,
//    chaque écriture ne touche qu'une entrée (pas d'écrasement entre deux requêtes simultanées).
//
// Fichiers locaux (chemins relus à chaque appel : dotenv et tests peuvent les changer) :
//  cards → DATA_FILE (data/cards.json, tableau de cartes), push → PUSH_FILE (data/push.json),
//  walletwallet → WALLETWALLET_FILE, welcomed → WELCOMED_FILE, autre clé → data/<clé>.json.
import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
// Sur Vercel le disque est en lecture seule sauf /tmp (sans Redis, les données y sont éphémères)
const DATA_DIR = () => process.env.VERCEL ? '/tmp/wallet-cards' : resolve(ROOT, 'data')

/** Fichier local d'une clé + forme du contenu ('array' = tableau d'objets indexés par id). */
const FILES = {
  cards: { env: 'DATA_FILE', name: 'cards.json', shape: 'array' },
  push: { env: 'PUSH_FILE', name: 'push.json' },
  walletwallet: { env: 'WALLETWALLET_FILE', name: 'walletwallet.json' },
  welcomed: { env: 'WELCOMED_FILE', name: 'welcomed.json' },
}
const fileOf = key => {
  const f = FILES[key]
  const custom = f && process.env[f.env]
  return {
    path: custom ? resolve(ROOT, custom) : resolve(DATA_DIR(), f?.name || `${key.replace(/[^\w-]+/g, '_')}.json`),
    shape: f?.shape || 'object',
  }
}

// ---------------------------------------------------------------------------
// Moteur fichiers : lecture/écriture atomique, opérations sérialisées par fichier
export function createFileKv({ resolveFile = fileOf } = {}) {
  const queues = new Map()
  const enqueue = (path, fn) => {
    const run = (queues.get(path) || Promise.resolve()).then(fn)
    queues.set(path, run.catch(() => {}))
    return run
  }
  async function readRaw(path) {
    try { return JSON.parse(await readFile(path, 'utf8')) } catch (e) {
      if (e.code === 'ENOENT' || e instanceof SyntaxError) return undefined
      throw e
    }
  }
  async function writeRaw(path, data) {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(tmp, JSON.stringify(data, null, 2))
    // Windows : rename peut échouer brièvement (EPERM/EBUSY) si le fichier est lu ailleurs
    for (let i = 0; ; i++) {
      try { return await rename(tmp, path) } catch (e) {
        if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await unlink(tmp).catch(() => {}); throw e }
        await new Promise(r => setTimeout(r, 20 * (i + 1)))
      }
    }
  }
  // Vue « table » d'un fichier : objet { champ: valeur } (tableau → indexé par id)
  const toMap = (data, shape) => {
    if (shape === 'array') return Object.fromEntries((Array.isArray(data) ? data : []).filter(x => x?.id).map(x => [x.id, x]))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  }
  const fromMap = (map, shape) => shape === 'array' ? Object.values(map) : map
  const table = (key, fn) => {
    const { path, shape } = resolveFile(key)
    return enqueue(path, async () => {
      const map = toMap(await readRaw(path), shape)
      const { result, write } = await fn(map)
      if (write) await writeRaw(path, fromMap(map, shape))
      return result
    })
  }
  return {
    backend: 'file',
    get: key => { const { path } = resolveFile(key); return enqueue(path, async () => (await readRaw(path)) ?? null) },
    set: (key, value) => { const { path } = resolveFile(key); return enqueue(path, () => writeRaw(path, value)) },
    del: key => { const { path } = resolveFile(key); return enqueue(path, () => unlink(path).catch(e => { if (e.code !== 'ENOENT') throw e })) },
    hget: (key, field) => table(key, m => ({ result: m[field] ?? null })),
    hgetall: key => table(key, m => ({ result: { ...m } })),
    hset: (key, field, value) => table(key, m => { m[field] = value; return { result: value, write: true } }),
    hsetnx: (key, field, value) => table(key, m => field in m ? { result: false } : (m[field] = value, { result: true, write: true })),
    hdel: (key, field) => table(key, m => field in m ? (delete m[field], { result: true, write: true }) : { result: false }),
  }
}

// ---------------------------------------------------------------------------
// Moteur Upstash Redis (API REST : POST <url> avec la commande en tableau JSON)
export function createRedisKv({ url, token, prefix = 'wc:', fetch: doFetch = globalThis.fetch } = {}) {
  const base = String(url).replace(/\/+$/, '')
  async function cmd(...args) {
    const res = await doFetch(base, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args.map(String)),
      signal: AbortSignal.timeout(10_000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data.error) throw Object.assign(new Error(`Stockage Redis : ${data.error || `erreur ${res.status}`}.`), { status: 503 })
    return data.result
  }
  const k = key => prefix + key
  const parse = v => { if (v == null) return null; try { return JSON.parse(v) } catch { return v } }
  return {
    backend: 'redis',
    get: async key => parse(await cmd('GET', k(key))),
    set: async (key, value) => { await cmd('SET', k(key), JSON.stringify(value)) },
    del: async key => { await cmd('DEL', k(key)) },
    hget: async (key, field) => parse(await cmd('HGET', k(key), field)),
    hgetall: async key => {
      const r = await cmd('HGETALL', k(key))
      if (r && !Array.isArray(r)) return Object.fromEntries(Object.entries(r).map(([f, v]) => [f, parse(v)]))
      const out = {}
      for (let i = 0; i + 1 < (r?.length || 0); i += 2) out[r[i]] = parse(r[i + 1])
      return out
    },
    hset: async (key, field, value) => { await cmd('HSET', k(key), field, JSON.stringify(value)); return value },
    hsetnx: async (key, field, value) => Number(await cmd('HSETNX', k(key), field, JSON.stringify(value))) === 1,
    hdel: async (key, field) => Number(await cmd('HDEL', k(key), field)) > 0,
  }
}

// ---------------------------------------------------------------------------
/** Paramètres Redis lus dans l'environnement, ou null (→ fichiers). */
export function redisEnv(env = process.env) {
  let url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL
  let token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN
  if (!url || !token) {
    // Vercel peut ajouter un préfixe choisi à la connexion (ex. STORAGE_KV_REST_API_URL)
    for (const k of Object.keys(env)) {
      const m = k.match(/^(.*?)(KV_REST_API_URL|UPSTASH_REDIS_REST_URL)$/)
      if (!m || !env[k]) continue
      const t = env[m[1] + m[2].replace('URL', 'TOKEN')]
      if (t) { url = env[k]; token = t; break }
    }
  }
  return url && token ? { url, token, prefix: env.KV_PREFIX ?? 'wc:' } : null
}

let current = null
/** Moteur actif, choisi au premier usage (après chargement de .env). */
export function backend() {
  if (!current) { const r = redisEnv(); current = r ? createRedisKv(r) : createFileKv() }
  return current
}
/** Tests : impose un moteur (null = re-détecter). */
export function _setKvForTests(impl = null) { current = impl }

export const kv = {
  get: key => backend().get(key),
  set: (key, value) => backend().set(key, value),
  del: key => backend().del(key),
  hget: (key, field) => backend().hget(key, field),
  hgetall: key => backend().hgetall(key),
  hset: (key, field, value) => backend().hset(key, field, value),
  hsetnx: (key, field, value) => backend().hsetnx(key, field, value),
  hdel: (key, field) => backend().hdel(key, field),
}
