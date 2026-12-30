// Notifications Web Push (gratuites, elles sonnent) envoyées depuis l'« espace client » /espace/:id.
// Abonnements stockés dans data/push.json : { [cardId]: [PushSubscription, ...] }.
// Clés VAPID : variables d'env, sinon générées une fois et gardées dans data/vapid.json.
import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import * as webpush from 'web-push'

const ROOT = resolve(import.meta.dirname, '..')
// Chemins résolus à l'usage (dotenv / tests peuvent les changer via PUSH_FILE et VAPID_FILE)
const pushPath = () => resolve(ROOT, process.env.PUSH_FILE || 'data/push.json')
const vapidPath = () => resolve(ROOT, process.env.VAPID_FILE || 'data/vapid.json')

let queue = Promise.resolve()
/** Sérialise les opérations sur le fichier (comme src/store.js). */
function enqueue(fn) {
  const run = queue.then(fn)
  queue = run.catch(() => {})
  return run
}

async function readAll() {
  try {
    const data = JSON.parse(await readFile(pushPath(), 'utf8'))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    throw e
  }
}

async function writeAll(data) {
  const path = pushPath()
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  // Windows : rename peut échouer brièvement (EPERM/EBUSY)
  for (let i = 0; ; i++) {
    try { return await rename(tmp, path) } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await unlink(tmp).catch(() => {}); throw e }
      await new Promise(r => setTimeout(r, 20 * (i + 1)))
    }
  }
}

// ---------- Clés VAPID ----------
let vapid = null
function loadVapid() {
  if (vapid) return vapid
  const subject = process.env.VAPID_SUBJECT || 'mailto:contact@dreamyyspace.com'
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return (vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject })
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
export const addSubscription = (cardId, sub) => enqueue(async () => {
  const all = await readAll()
  const list = (all[cardId] || []).filter(s => s.endpoint !== sub.endpoint)
  list.push(clean(sub))
  all[cardId] = list.slice(-20) // 20 appareils max par carte
  await writeAll(all)
  return all[cardId].length
})

/** Retire un abonnement par endpoint ; renvoie le nombre d'abonnés restants. */
export const removeSubscription = (cardId, endpoint) => enqueue(async () => {
  const all = await readAll()
  const list = (all[cardId] || []).filter(s => s.endpoint !== endpoint)
  if (list.length) all[cardId] = list; else delete all[cardId]
  await writeAll(all)
  return list.length
})

/** Retire tous les abonnements d'une carte (carte supprimée). */
export const removeAllSubscriptions = cardId => enqueue(async () => {
  const all = await readAll()
  if (!all[cardId]) return 0
  const n = all[cardId].length
  delete all[cardId]
  await writeAll(all)
  return n
})

export const listSubscriptions = cardId => enqueue(async () => (await readAll())[cardId] || [])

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
    url: typeof url === 'string' && url.startsWith('/') ? url : `/espace/${cardId}`,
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
    await enqueue(async () => {
      const all = await readAll()
      const list = (all[cardId] || []).filter(s => !dead.includes(s.endpoint))
      if (list.length) all[cardId] = list; else delete all[cardId]
      await writeAll(all)
    })
  }
  return { sent, failed, removed: dead.length }
}
