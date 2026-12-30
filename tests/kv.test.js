// Stockage clé → JSON : moteur fichiers (data/*.json) et moteur Redis REST (faux fetch).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileKv, createRedisKv, redisEnv } from '../src/kv.js'

const dir = mkdtempSync(join(tmpdir(), 'kv-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const files = { cards: { path: join(dir, 'cards.json'), shape: 'array' } }
const fileKv = createFileKv({ resolveFile: key => files[key] || { path: join(dir, `${key}.json`), shape: 'object' } })

test('kv fichiers : valeurs entières get / set / del', async () => {
  assert.equal(await fileKv.get('vapid'), null)
  await fileKv.set('vapid', { a: 1 })
  assert.deepEqual(await fileKv.get('vapid'), { a: 1 })
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'vapid.json'), 'utf8')), { a: 1 })
  await fileKv.del('vapid')
  assert.equal(existsSync(join(dir, 'vapid.json')), false)
  await fileKv.del('vapid') // absent : pas d'erreur
})

test('kv fichiers : tables, anciens fichiers relus tels quels', async () => {
  // anciens formats : cards.json = tableau, walletwallet.json = objet (valeur texte ou objet)
  writeFileSync(files.cards.path, JSON.stringify([{ id: 'a', n: 1 }, { id: 'b', n: 2 }]))
  writeFileSync(join(dir, 'walletwallet.json'), JSON.stringify({ c1: 'SERIAL-1', c2: { serial: 'S2' } }))
  assert.deepEqual(await fileKv.hget('cards', 'b'), { id: 'b', n: 2 })
  assert.deepEqual(Object.keys(await fileKv.hgetall('cards')), ['a', 'b'])
  assert.equal(await fileKv.hget('walletwallet', 'c1'), 'SERIAL-1')
  await fileKv.hset('cards', 'c', { id: 'c', n: 3 })
  assert.equal(JSON.parse(readFileSync(files.cards.path, 'utf8')).length, 3, 'reste un tableau')
  assert.equal(await fileKv.hdel('cards', 'a'), true)
  assert.equal(await fileKv.hdel('cards', 'a'), false)
  assert.equal(await fileKv.hget('cards', 'zzz'), null)
  assert.equal(await fileKv.hsetnx('welcomed', 's', 1), true)
  assert.equal(await fileKv.hsetnx('welcomed', 's', 2), false)
  assert.equal(await fileKv.hget('welcomed', 's'), 1)
})

test('kv fichiers : écritures simultanées sans perte', async () => {
  await Promise.all(Array.from({ length: 40 }, (_, i) => fileKv.hset('push', `k${i}`, [i])))
  assert.equal(Object.keys(await fileKv.hgetall('push')).length, 40)
  const claims = await Promise.all(Array.from({ length: 10 }, () => fileKv.hsetnx('welcomed', 'once', true)))
  assert.equal(claims.filter(Boolean).length, 1, 'une seule réservation gagne')
})

// Faux serveur Upstash : interprète les commandes REST sur une Map en mémoire
function fakeUpstash(token = 'tok') {
  const data = new Map(), calls = []
  const fetch = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization, cmd: JSON.parse(opts.body) })
    if (opts.headers.Authorization !== `Bearer ${token}`) return new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 401 })
    const [c, key, field, value] = JSON.parse(opts.body)
    const h = () => { if (!data.has(key)) data.set(key, new Map()); return data.get(key) }
    let result
    switch (c) {
      case 'GET': result = data.get(key) ?? null; break
      case 'SET': data.set(key, field); result = 'OK'; break
      case 'DEL': result = data.delete(key) ? 1 : 0; break
      case 'HGET': result = data.get(key)?.get(field) ?? null; break
      case 'HSET': result = h().has(field) ? 0 : 1; h().set(field, value); break
      case 'HSETNX': result = h().has(field) ? 0 : (h().set(field, value), 1); break
      case 'HDEL': result = data.get(key)?.delete(field) ? 1 : 0; break
      case 'HGETALL': result = [...(data.get(key) || new Map())].flat(); break
      default: return new Response(JSON.stringify({ error: `ERR unknown command ${c}` }), { status: 400 })
    }
    return new Response(JSON.stringify({ result }), { status: 200 })
  }
  return { fetch, data, calls }
}

test('kv Redis : commandes REST, préfixe et JSON', async () => {
  const up = fakeUpstash()
  const r = createRedisKv({ url: 'https://exemple.upstash.io/', token: 'tok', prefix: 'wc:', fetch: up.fetch })
  assert.equal(r.backend, 'redis')
  await r.set('vapid', { publicKey: 'x' })
  assert.deepEqual(await r.get('vapid'), { publicKey: 'x' })
  assert.deepEqual(up.calls[0], { url: 'https://exemple.upstash.io', auth: 'Bearer tok', cmd: ['SET', 'wc:vapid', '{"publicKey":"x"}'] })
  await r.del('vapid')
  assert.equal(await r.get('vapid'), null)

  await r.hset('cards', 'a', { id: 'a', points: 3 })
  await r.hset('cards', 'b', { id: 'b' })
  assert.deepEqual(await r.hget('cards', 'a'), { id: 'a', points: 3 })
  assert.equal(await r.hget('cards', 'zz'), null)
  assert.deepEqual(await r.hgetall('cards'), { a: { id: 'a', points: 3 }, b: { id: 'b' } })
  assert.deepEqual(await r.hgetall('vide'), {})
  assert.equal(await r.hdel('cards', 'a'), true)
  assert.equal(await r.hdel('cards', 'a'), false)
  assert.equal(await r.hsetnx('welcomed', 'S1', { at: 1 }), true)
  assert.equal(await r.hsetnx('welcomed', 'S1', { at: 2 }), false)
  assert.deepEqual(await r.hget('welcomed', 'S1'), { at: 1 })
  assert.ok(up.data.has('wc:cards') && up.data.has('wc:welcomed'))
})

test('kv Redis : erreur claire si le jeton est refusé', async () => {
  const r = createRedisKv({ url: 'https://exemple.upstash.io', token: 'mauvais', fetch: fakeUpstash().fetch })
  await assert.rejects(r.get('x'), e => e.status === 503 && /Redis : WRONGPASS/.test(e.message))
})

test('redisEnv : noms Upstash ou Vercel KV, sinon fichiers', () => {
  assert.equal(redisEnv({}), null)
  assert.equal(redisEnv({ UPSTASH_REDIS_REST_URL: 'u' }), null)
  assert.deepEqual(redisEnv({ UPSTASH_REDIS_REST_URL: 'u', UPSTASH_REDIS_REST_TOKEN: 't' }), { url: 'u', token: 't', prefix: 'wc:' })
  assert.deepEqual(redisEnv({ KV_REST_API_URL: 'u2', KV_REST_API_TOKEN: 't2', KV_PREFIX: 'x:' }), { url: 'u2', token: 't2', prefix: 'x:' })
})
