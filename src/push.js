// Notifications Web Push (gratuites, elles sonnent) envoyées depuis l'« espace client » /espace/:id.
// Abonnements stockés via src/kv.js, table « push » : { [cardId]: [PushSubscription, ...] }
// (local : data/push.json ; en ligne : hash Redis, une entrée par carte).
// Clés VAPID : VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (obligatoires en ligne : `npm run vapid`),
// sinon (local) générées une fois et gardées dans data/vapid.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import * as webpush from 'web-push'
import { kv } from './kv.js'
import { config } from './config.js'

const ROOT = resolve(import.meta.dirname, '..')
const vapidPath = () => resolve(ROOT, process.env.VAPID_FILE || 'data/vapid.json')
const KEY = 'push'

// Lecture-modification-écriture d'une carte à la fois (deux abonnements simultanés ne s'écrasent pas)
const locks = new Map()
function withCard(cardId, fn) {
  const run = (locks.get(cardId) || Promise.resolve()).then(fn)
  const tail = run.catch(() => {})
  locks.set(cardId, tail)
  tail.then(() => { if (locks.get(cardId) === tail) locks.delete(cardId) })
  return run
}
const readList = async cardId => { const l = await kv.hget(KEY, cardId); return Array.isArray(l) ? l : [] }
const writeList = (cardId, list) => list.length ? kv.hset(KEY, cardId, list) : kv.hdel(KEY, cardId)

// ---------- Clés VAPID ----------
let vapid = null
function loadVapid() {
  if (vapid) return vapid
  const subject = process.env.VAPID_SUBJECT || 'mailto:contact@dreamyyspace.com'
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return (vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject })
  }
  if (config.serverless) {
    throw Object.assign(new Error('Alertes web indisponibles : ajoutez VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY (npm run vapid).'), { status: 503 })
  }
  const path = vapidPath()
  try {
    const k = JSON.parse(readFileSync(path, 'utf8'))
    if (k.publicKey && k.privateKey) return (vapid = { publicKey: k.publicKey, privateKey: k.privateKey, subject })
  } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e }
  // Première fois : on génère et on garde (changer les clés invaliderait tous les abonnements)
  const k = webpush.generateVAPIDKeys()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ publicKey: k.publicKey, privateKey: k.privateKey, createdAt: new Date().toISOString() }, null, 2))
  return (vapid = { ...k, subject })
}

/** Clé publique VAPID (base64url) à donner au navigateur pour s'abonner. */
export const getVapidPublicKey = () => loadVapid().publicKey

// ---------- Abonnements ----------
/** Garde seulement les champs utiles d'une PushSubscription. */
const clean = s => ({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, createdAt: new Date().toISOString() })

/** Ajoute (ou remplace, même endpoint) un abonnement ; renvoie le nombre d'abonnés de la carte. */
export const addSubscription = (cardId, sub) => withCard(cardId, async () => {
  const list = (await readList(cardId)).filter(s => s.endpoint !== sub.endpoint)
  list.push(clean(sub))
  const kept = list.slice(-20) // 20 appareils max par carte
  await writeList(cardId, kept)
  return kept.length
})

/** Retire un abonnement par endpoint ; renvoie le nombre d'abonnés restants. */
export const removeSubscription = (cardId, endpoint) => withCard(cardId, async () => {
  const list = (await readList(cardId)).filter(s => s.endpoint !== endpoint)
  await writeList(cardId, list)
  return list.length
})

/** Retire tous les abonnements d'une carte (carte supprimée). */
export const removeAllSubscriptions = cardId => withCard(cardId, async () => {
  const n = (await readList(cardId)).length
  if (n) await kv.hdel(KEY, cardId)
  return n
})

export const listSubscriptions = cardId => readList(cardId)

/** Nombre d'appareils abonnés aux alertes de la carte. */
export const countSubscribers = async cardId => (await listSubscriptions(cardId)).length

// Envoi : remplaçable dans les tests (pas d'appel réseau)
let sender = (sub, payload, options) => webpush.sendNotification(sub, payload, options)
export function _setSenderForTests(fn) { sender = fn || ((s, p, o) => webpush.sendNotification(s, p, o)) }
export function _resetVapidForTests() { vapid = null }

/**
 * Envoie une notification à tous les appareils abonnés à la carte.
 * Les abonnements expirés (404/410) sont supprimés.
 * @returns {Promise<{sent:number, failed:number, removed:number}>}
 */
export async function sendPushToCard(cardId, { title, body, url } = {}) {
  const subs = await listSubscriptions(cardId)
  if (!subs.length) return { sent: 0, failed: 0, removed: 0 }
  const k = loadVapid()
  const payload = JSON.stringify({
    title: String(title || 'Nouveau message').slice(0, 80),
    body: String(body || '').slice(0, 300),
    url: typeof url === 'string' && url.startsWith('/') ? url : `${config.basePath}/espace/${cardId}`,
    tag: `carte-${cardId}`,
  })
  const options = { vapidDetails: { subject: k.subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 24 * 3600, urgency: 'high' }
  let sent = 0, failed = 0
  const dead = []
  await Promise.all(subs.map(async s => {
    try { await sender(s, payload, options); sent++ } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint)
      else { failed++; console.error(`Push échoué (${e?.statusCode || e?.message})`) }
    }
  }))
  if (dead.length) {
    await withCard(cardId, async () => writeList(cardId, (await readList(cardId)).filter(s => !dead.includes(s.endpoint))))
  }
  return { sent, failed, removed: dead.length }
}
