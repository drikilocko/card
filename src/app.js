// Application Express (sans listen) : API des cartes + Apple Wallet (.pkpass) + Google Wallet.
// Utilisée par server.js (serveur local permanent) et par api/index.js (fonction Vercel).
//
// Préfixe : toutes les routes répondent sous BASE_PATH (ex. /cartes, derrière le proxy du
// portfolio) ET sans préfixe (visite directe de l'URL Vercel, développement local).
import { redisEnv } from './kv.js'
import express from 'express'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import QRCode from 'qrcode'
import { config, status } from './config.js'
import { normalizeCard, demoCard } from './model.js'
import { listCards, getCard, saveCard, deleteCard } from './store.js'
import { buildPkpass } from './apple/pass.js'
import { createSaveUrl } from './google/wallet.js'
import { renderGoogleLogo } from './assets.js'
import { requireAdmin } from './auth.js'
import { pushRouter } from './routes/push.js'
import { businessRouter } from './routes/business.js'
import { designsRouter } from './routes/designs.js'
import { sendPushToCard, countSubscribers, removeAllSubscriptions } from './push.js'
import { walletwalletEnabled, getWalletWalletPass, notifyWalletWallet, syncWalletWallet, revokeWalletWallet, checkWelcome, runWelcomeRound } from './walletwallet.js'
import { PUBLIC_DIR, sendHtml, baseOf } from './html.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Limite de débit simple en mémoire : 120 requêtes / minute / IP sur /api
const WINDOW_MS = 60_000, MAX_REQ = 120
const hits = new Map()
setInterval(() => { const now = Date.now(); for (const [ip, h] of hits) if (now - h.start > WINDOW_MS) hits.delete(ip) }, WINDOW_MS).unref()
function rateLimit(req, res, next) {
  const ip = req.ip || 'inconnu', now = Date.now()
  let h = hits.get(ip)
  if (!h || now - h.start > WINDOW_MS) { h = { start: now, count: 0 }; hits.set(ip, h) }
  if (++h.count > MAX_REQ) {
    res.set('Retry-After', String(Math.ceil((h.start + WINDOW_MS - now) / 1000)))
    return res.status(429).json({ error: 'Trop de requêtes, réessayez dans une minute.' })
  }
  next()
}

// Charge la carte :id (format uuid vérifié avant d'interroger le stockage)
async function loadCard(id) {
  if (!UUID.test(id)) throw httpError(400, 'Identifiant de carte invalide.')
  const card = await getCard(id)
  if (!card) throw httpError(404, 'Carte introuvable.')
  return card
}

const routes = express.Router()

// Mot de passe sur l'éditeur et l'API commerçant (avant les fichiers statiques)
routes.use(requireAdmin)

// Pages HTML : balise <meta name="app-base"> + liens absolus préfixés
routes.get('/', (req, res) => sendHtml(res, 'index.html'))
routes.get(/^\/([\w-]+)\.html$/, (req, res, next) => existsSync(resolve(PUBLIC_DIR, `${req.params[0]}.html`)) ? sendHtml(res, `${req.params[0]}.html`) : next())
// Manifeste général : chemins préfixés
routes.get('/manifest.webmanifest', (req, res) => {
  const base = baseOf(res)
  const m = JSON.parse(readFileSync(resolve(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8'))
  const fix = u => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? base + u : u
  m.start_url = fix(m.start_url); m.scope = fix(m.scope)
  if (m.id) m.id = fix(m.id)
  m.icons = (m.icons || []).map(i => ({ ...i, src: fix(i.src) }))
  res.type('application/manifest+json').set('Cache-Control', 'no-cache').send(JSON.stringify(m))
})
// Service worker : jamais en cache longtemps (sinon les mises à jour n'arrivent pas)
routes.get('/sw.js', (req, res, next) => { res.set('Cache-Control', 'no-cache'); next() })
routes.use(express.static(PUBLIC_DIR, { index: false, extensions: false }))
routes.use('/api', rateLimit, express.json({ limit: '1mb' }))

routes.get('/api/status', (req, res) => {
  const s = status(), ww = walletwalletEnabled()
  res.json({ apple: s.apple || ww, google: s.google || ww, provider: ww && !s.apple ? 'walletwallet' : 'propre', publicUrl: config.publicBase, basePath: config.basePath, storage: redisEnv() ? 'redis' : 'fichiers', storageVars: Object.keys(process.env).filter(k => /REDIS|KV_|UPSTASH/.test(k)) })
})
// Carte de démo avec le logo Dreamspace
const DREAMSPACE_LOGO = (() => { try { return 'data:image/png;base64,' + readFileSync(resolve(PUBLIC_DIR, 'brand/dreamspace-logo.png')).toString('base64') } catch { return null } })()
routes.get('/api/demo', (req, res) => res.json({ ...demoCard(), logoPng: DREAMSPACE_LOGO }))

routes.get('/api/cards', async (req, res) => res.json(await listCards()))

// Un client = une carte par entreprise : même entreprise + même numéro de membre → refus (409)
const sameKey = (a, b) => a.organization.trim().toLowerCase() === b.organization.trim().toLowerCase()
  && a.memberId.trim().toLowerCase() === b.memberId.trim().toLowerCase()
async function assertUnique(card) {
  const twin = (await listCards()).find(c => c.id !== card.id && sameKey(c, card))
  if (twin) {
    const e = httpError(409, `Ce client a déjà une carte (n° ${twin.memberId}${twin.holderName ? ', ' + twin.holderName : ''}). Modifiez-la au lieu d'en créer une nouvelle.`)
    e.existingId = twin.id
    throw e
  }
}

routes.post('/api/cards', async (req, res) => {
  const card = normalizeCard(req.body || {})
  await assertUnique(card)
  await saveCard(card)
  res.status(201).json(card)
})

routes.get('/api/cards/:id', async (req, res) => res.json(await loadCard(req.params.id)))

routes.put('/api/cards/:id', async (req, res) => {
  const old = await loadCard(req.params.id)
  const card = normalizeCard({ ...(req.body || {}), id: old.id, createdAt: old.createdAt }, { keepId: true })
  await assertUnique(card)
  await saveCard(card)
  // carte déjà sur des téléphones → on pousse la nouvelle version (notification si les points changent)
  let wallet = null
  if (walletwalletEnabled()) {
    try { wallet = await syncWalletWallet(card) } catch (e) { wallet = { error: e.message } }
  }
  res.json({ ...card, wallet })
})

routes.delete('/api/cards/:id', async (req, res) => {
  const card = await loadCard(req.params.id)
  // supprimée aussi chez WalletWallet : la carte devient invalide sur les téléphones
  if (walletwalletEnabled()) await revokeWalletWallet(card.id).catch(e => console.error(e.message))
  await removeAllSubscriptions(card.id)
  await deleteCard(card.id)
  res.status(204).end()
})

// Apple Wallet : .pkpass (non signé en mode démo, envoyé quand même)
routes.get('/api/cards/:id/apple.pkpass', async (req, res) => {
  const card = await loadCard(req.params.id)
  // Sans certificat Apple à nous mais avec WalletWallet : carte signée par WalletWallet (vraie carte)
  const viaWW = !status().apple && walletwalletEnabled()
  const { buffer, signed } = viaWW
    ? { buffer: (await getWalletWalletPass(card)).pkpass, signed: true }
    : await buildPkpass(card, config.apple)
  const name = (card.organization || 'carte').normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'carte'
  res.set({
    'Content-Type': 'application/vnd.apple.pkpass',
    'Content-Disposition': `attachment; filename="${name}-carte.pkpass"`,
    'X-Pass-Signed': String(Boolean(signed)),
    'Cache-Control': 'no-store',
  })
  res.send(buffer)
})

// Notification : nouveau message sur la carte → s'affiche sur l'écran verrouillé du client
routes.post('/api/cards/:id/notify', async (req, res) => {
  const card = await loadCard(req.params.id)
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 200) : ''
  if (!message) throw httpError(400, 'Message vide.')
  // Même message sur la carte Wallet (silencieux) ET en alerte web (qui sonne)
  const [wallet, push] = await Promise.allSettled([
    walletwalletEnabled() ? notifyWalletWallet(card, message) : Promise.reject(httpError(409, 'Wallet non configuré.')),
    countSubscribers(card.id).then(n => n > 0 ? sendPushToCard(card.id, { title: card.organization, body: message }) : { sent: 0, failed: 0, removed: 0 }),
  ])
  if (wallet.status === 'rejected' && !(push.value?.sent > 0)) throw wallet.reason
  res.json({
    ...(wallet.status === 'fulfilled' ? wallet.value : { notifiedDevices: 0, walletError: wallet.reason.message }),
    push: push.status === 'fulfilled' ? push.value : { sent: 0, error: push.reason.message },
  })
})

// Bienvenue sans tâche de fond : la page client demande « ma carte est-elle installée ? ».
// Dès qu'un téléphone l'a enregistrée (depuis 15 s), la notification de bienvenue part, une seule fois.
// Au plus un vrai appel WalletWallet par carte toutes les 8 s (sinon réponse en cache).
routes.post('/api/cards/:id/welcome-check', async (req, res) => {
  const card = await loadCard(req.params.id)
  const r = await checkWelcome(card)
  res.set('Cache-Control', 'no-store').json({ done: Boolean(r.done), devices: Number(r.devices) || 0, ...(r.waiting ? { waiting: true } : {}) })
})

// Cron Vercel (optionnel) : un tour de bienvenue sur toutes les cartes. Vercel envoie
// « Authorization: Bearer <CRON_SECRET> ».
const sameSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }
routes.get('/api/cron/welcome', async (req, res) => {
  const secret = process.env.CRON_SECRET
  if (!secret) throw httpError(404, 'Route introuvable.')
  if (!sameSecret(req.headers.authorization || '', `Bearer ${secret}`)) throw httpError(401, 'Secret invalide.')
  res.set('Cache-Control', 'no-store').json(await runWelcomeRound(getCard))
})

// Page client « 1 lien pour tous » : détecte iPhone / Android et ouvre le bon portefeuille
routes.get('/c/:id', async (req, res) => {
  // la page affiche elle-même un message clair si la carte n'existe pas (ancien lien…)
  if (!UUID.test(req.params.id)) throw httpError(404, 'Carte introuvable.')
  sendHtml(res, 'add.html')
})
// QR code de cette page (affiché sur ordinateur, à imprimer en caisse…) : toujours l'adresse publique
routes.get('/c/:id/qr.svg', async (req, res) => {
  const card = await loadCard(req.params.id)
  const svg = await QRCode.toString(`${config.publicBase}/c/${card.id}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(svg)
})

// Google Wallet : lien « Ajouter à Google Wallet » (ou aperçu en mode démo)
routes.get('/api/cards/:id/google', async (req, res) => {
  const card = await loadCard(req.params.id)
  if (!status().google && walletwalletEnabled()) {
    const ww = await getWalletWalletPass(card)
    return res.json({ url: ww.googleSaveUrl, demo: !ww.googleSaveUrl, via: 'walletwallet', shareUrl: ww.shareUrl })
  }
  res.json(await createSaveUrl(card, config.google, config.publicBase))
})

routes.get('/api/cards/:id/google-logo.png', async (req, res) => {
  const card = await loadCard(req.params.id)
  res.type('png').set('Cache-Control', 'public, max-age=300').send(await renderGoogleLogo(card))
})

// Espace client + alertes web (notifications qui sonnent)
routes.use(pushRouter)
// Outils comptoir : points +/−, statut de la carte sur les téléphones
routes.use(businessRouter)
routes.use(designsRouter)   // designs de carte : liste + images PNG

routes.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable.' }))

export const app = express()
app.disable('x-powered-by')
// Vercel : derrière son proxy (et celui du portfolio) ; local : seulement localhost
app.set('trust proxy', config.serverless ? true : 'loopback')

const withBase = base => (req, res, next) => { res.locals.base = base; next() }
if (config.basePath) app.use(config.basePath, withBase(config.basePath), routes)
app.use(withBase(''), routes)

// Gestion des erreurs : jamais de pile renvoyée au client
app.use((err, req, res, next) => {
  let code = Number(err.status || err.statusCode) || 500
  let message = err.message
  if (err.type === 'entity.too.large') message = 'Requête trop volumineuse (1 Mo max).'
  else if (err.type === 'entity.parse.failed') message = 'JSON invalide.'
  else if (code >= 500 && !(code === 502 || code === 503)) { console.error(err); message = 'Erreur interne du serveur.' }
  if (res.headersSent) return next(err)
  res.status(code).json({ error: message, ...(err.existingId ? { existingId: err.existingId } : {}) })
})

export default app
