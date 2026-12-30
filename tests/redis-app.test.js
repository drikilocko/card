// L'app complète sur le moteur Redis (faux serveur Upstash REST local) : cartes et abonnements.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

const data = new Map()
const upstash = createServer((req, res) => {
  let body = ''
  req.on('data', d => body += d).on('end', () => {
    const send = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (req.headers.authorization !== 'Bearer jeton') return send(401, { error: 'WRONGPASS' })
    const [c, key, field, value] = JSON.parse(body)
    const h = () => { if (!data.has(key)) data.set(key, new Map()); return data.get(key) }
    const r = {
      GET: () => data.get(key) ?? null, SET: () => (data.set(key, field), 'OK'), DEL: () => +data.delete(key),
      HGET: () => data.get(key)?.get(field) ?? null, HSET: () => (h().set(field, value), 1),
      HSETNX: () => h().has(field) ? 0 : (h().set(field, value), 1), HDEL: () => +(data.get(key)?.delete(field) ?? false),
      HGETALL: () => [...(data.get(key) || new Map())].flat(),
    }[c]
    r ? send(200, { result: r() }) : send(400, { error: 'ERR' })
  })
})
await new Promise(r => upstash.listen(0, '127.0.0.1', r))
Object.assign(process.env, {
  KV_REST_API_URL: `http://127.0.0.1:${upstash.address().port}`, KV_REST_API_TOKEN: 'jeton',
  WALLETWALLET_API_KEY: '', ADMIN_PASSWORD: '', VAPID_PUBLIC_KEY: 'B' + 'x'.repeat(86), VAPID_PRIVATE_KEY: 'y'.repeat(43),
})
const { app } = await import('../src/app.js')

let server, base
before(async () => { server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}` })
after(async () => { await new Promise(r => server.close(r)); await new Promise(r => upstash.close(r)) })

const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })

test('Redis : cartes et abonnements stockés dans des hash wc:*', async () => {
  const card = await (await post('/api/cards', { organization: 'Redis Café', holderName: 'Ama' })).json()
  assert.ok(data.get('wc:cards').has(card.id))
  assert.equal((await (await fetch(`${base}/api/cards`)).json()).length, 1)
  assert.equal((await (await fetch(`${base}/api/cards/${card.id}`)).json()).organization, 'Redis Café')
  assert.equal((await (await fetch(`${base}/api/push/key`)).json()).publicKey, process.env.VAPID_PUBLIC_KEY, 'clé VAPID lue dans l\'environnement')
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x1', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }
  assert.deepEqual(await (await post(`/api/cards/${card.id}/push/subscribe`, sub)).json(), { subscribers: 1 })
  assert.equal(JSON.parse(data.get('wc:push').get(card.id)).length, 1)
  assert.equal((await fetch(`${base}/api/cards/${card.id}`, { method: 'DELETE' })).status, 204)
  assert.equal(data.get('wc:cards').has(card.id), false)
  assert.equal(data.get('wc:push').has(card.id), false)
})
