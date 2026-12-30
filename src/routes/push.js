// Routes de l'espace client et des alertes Web Push. Monté par server.js : app.use(pushRouter).
import express from 'express'
import { resolve } from 'node:path'
import { getCard } from '../store.js'
import { getVapidPublicKey, addSubscription, removeSubscription } from '../push.js'

export const pushRouter = express.Router()

const PUBLIC = resolve(import.meta.dirname, '..', '..', 'public')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/
const httpError = (status, message) => Object.assign(new Error(message), { status })

async function loadCard(id) {
  if (!UUID.test(id)) throw httpError(400, 'Identifiant de carte invalide.')
  const card = await getCard(id)
  if (!card) throw httpError(404, 'Carte introuvable.')
  return card
}

/** Vérifie une PushSubscription envoyée par le navigateur ; renvoie un message d'erreur ou null. */
export function invalidSubscription(sub) {
  if (!sub || typeof sub !== 'object' || Array.isArray(sub)) return 'Abonnement manquant.'
  if (JSON.stringify(sub).length > 4096) return 'Abonnement trop volumineux.'
  const { endpoint, keys } = sub
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return 'Adresse d\'abonnement invalide.'
  try { if (new URL(endpoint).protocol !== 'https:') throw 0 } catch { return 'L\'adresse d\'abonnement doit être en https.' }
  if (!keys || typeof keys !== 'object') return 'Clés d\'abonnement manquantes.'
  const ok = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max && B64URL.test(v)
  if (!ok(keys.p256dh, 40, 200) || !ok(keys.auth, 8, 100)) return 'Clés d\'abonnement invalides.'
  return null
}

const json = express.json({ limit: '8kb' })

// Page « espace client » (installable sur l'écran d'accueil)
pushRouter.get('/espace/:id', async (req, res) => {
  await loadCard(req.params.id)
  res.set('Cache-Control', 'no-cache').sendFile(resolve(PUBLIC, 'espace.html'))
})

// Manifeste propre à chaque carte : l'app installée rouvre directement CET espace
pushRouter.get('/espace/:id/manifest.webmanifest', async (req, res) => {
  const card = await loadCard(req.params.id)
  const start = `/espace/${card.id}`
  res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify({
    id: start,
    name: card.organization,
    short_name: card.organization.slice(0, 12),
    description: `${card.title} ${card.organization}`,
    start_url: start,
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    lang: 'fr',
    theme_color: card.colors.background,
    background_color: card.colors.background,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }))
})

pushRouter.get('/api/push/key', (req, res) => res.json({ publicKey: getVapidPublicKey() }))

pushRouter.post('/api/cards/:id/push/subscribe', json, async (req, res) => {
  const card = await loadCard(req.params.id)
  const err = invalidSubscription(req.body)
  if (err) throw httpError(400, err)
  res.status(201).json({ subscribers: await addSubscription(card.id, req.body) })
})

pushRouter.post('/api/cards/:id/push/unsubscribe', json, async (req, res) => {
  const card = await loadCard(req.params.id)
  const endpoint = req.body?.endpoint
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > 1024) throw httpError(400, 'Adresse d\'abonnement invalide.')
  res.json({ subscribers: await removeSubscription(card.id, endpoint) })
})

// Erreurs de ce routeur : toujours du JSON en français, jamais de pile
pushRouter.use((err, req, res, next) => {
  let code = Number(err.status || err.statusCode) || 500
  let message = err.message
  if (err.type === 'entity.too.large') message = 'Requête trop volumineuse.'
  else if (err.type === 'entity.parse.failed') message = 'JSON invalide.'
  else if (code >= 500) { console.error(err); message = 'Erreur interne du serveur.' }
  if (res.headersSent) return next(err)
  res.status(code).json({ error: message })
})
