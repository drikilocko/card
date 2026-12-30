// Serveur HTTP de l'MVP : API des cartes + génération Apple Wallet (.pkpass) et Google Wallet.
import express from 'express'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { config, status } from './src/config.js'
import { normalizeCard, demoCard } from './src/model.js'
import { listCards, getCard, saveCard, deleteCard } from './src/store.js'
import { buildPkpass } from './src/apple/pass.js'
import { createSaveUrl } from './src/google/wallet.js'
import { renderGoogleLogo } from './src/assets.js'
import QRCode from 'qrcode'
import { readFileSync } from 'node:fs'
import { requireAdmin, adminEnabled } from './src/auth.js'
import { pushRouter } from './src/routes/push.js'
import { businessRouter } from './src/routes/business.js'
import { sendPushToCard, countSubscribers, removeAllSubscriptions } from './src/push.js'
import { walletwalletEnabled, getWalletWalletPass, notifyWalletWallet, startWelcomeWatcher, syncWalletWallet, revokeWalletWallet } from './src/walletwallet.js'

export const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 'loopback')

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

// Mot de passe sur l'éditeur et l'API commerçant (avant les fichiers statiques)
app.use(requireAdmin)
app.use(express.static(resolve(import.meta.dirname, 'public')))
app.use('/api', rateLimit, express.json({ limit: '1mb' }))

// Charge la carte :id (format uuid vérifié avant d'interroger le stockage)
async function loadCard(id) {
  if (!UUID.test(id)) throw httpError(400, 'Identifiant de carte invalide.')
  const card = await getCard(id)
  if (!card) throw httpError(404, 'Carte introuvable.')
  return card
}

app.get('/api/status', (req, res) => {
  const s = status(), ww = walletwalletEnabled()
  res.json({ apple: s.apple || ww, google: s.google || ww, provider: ww && !s.apple ? 'walletwallet' : 'propre', publicUrl: config.publicUrl })
})
// Carte de démo avec le logo Dreamspace
const DREAMSPACE_LOGO = (() => { try { return 'data:image/png;base64,' + readFileSync(resolve(import.meta.dirname, 'public/brand/dreamspace-logo.png')).toString('base64') } catch { return null } })()
app.get('/api/demo', (req, res) => res.json({ ...demoCard(), logoPng: DREAMSPACE_LOGO }))

app.get('/api/cards', async (req, res) => res.json(await listCards()))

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

app.post('/api/cards', async (req, res) => {
  const card = normalizeCard(req.body || {})
  await assertUnique(card)
  await saveCard(card)
  res.status(201).json(card)
})

app.get('/api/cards/:id', async (req, res) => res.json(await loadCard(req.params.id)))

app.put('/api/cards/:id', async (req, res) => {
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

app.delete('/api/cards/:id', async (req, res) => {
  const card = await loadCard(req.params.id)
  // supprimée aussi chez WalletWallet : la carte devient invalide sur les téléphones
  if (walletwalletEnabled()) await revokeWalletWallet(card.id).catch(e => console.error(e.message))
  await removeAllSubscriptions(card.id)
  await deleteCard(card.id)
  res.status(204).end()
})

// Apple Wallet : .pkpass (non signé en mode démo, envoyé quand même)
app.get('/api/cards/:id/apple.pkpass', async (req, res) => {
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
app.post('/api/cards/:id/notify', async (req, res) => {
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

// Page client « 1 lien pour tous » : détecte iPhone / Android et ouvre le bon portefeuille
app.get('/c/:id', async (req, res) => {
  // la page affiche elle-même un message clair si la carte n'existe pas (ancien lien…)
  if (!UUID.test(req.params.id)) throw httpError(404, 'Carte introuvable.')
  res.sendFile(resolve(import.meta.dirname, 'public', 'add.html'))
})
// QR code de cette page (affiché sur ordinateur, à imprimer en caisse…)
app.get('/c/:id/qr.svg', async (req, res) => {
  const card = await loadCard(req.params.id)
  const svg = await QRCode.toString(`${config.publicUrl}/c/${card.id}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(svg)
})

// Google Wallet : lien « Ajouter à Google Wallet » (ou aperçu en mode démo)
app.get('/api/cards/:id/google', async (req, res) => {
  const card = await loadCard(req.params.id)
  if (!status().google && walletwalletEnabled()) {
    const ww = await getWalletWalletPass(card)
    return res.json({ url: ww.googleSaveUrl, demo: !ww.googleSaveUrl, via: 'walletwallet', shareUrl: ww.shareUrl })
  }
  res.json(await createSaveUrl(card, config.google, config.publicUrl))
})

app.get('/api/cards/:id/google-logo.png', async (req, res) => {
  const card = await loadCard(req.params.id)
  res.type('png').set('Cache-Control', 'public, max-age=300').send(await renderGoogleLogo(card))
})

// Espace client + alertes web (notifications qui sonnent)
app.use(pushRouter)
// Outils comptoir : points +/−, statut de la carte sur les téléphones
app.use(businessRouter)

app.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable.' }))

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

// Démarrage uniquement si lancé directement (pas lors d'un import par les tests)
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  app.listen(config.port, () => {
    const s = status()
    console.log(`Wallet Cards : ${config.publicUrl} (port ${config.port})`)
    const ww = walletwalletEnabled()
    console.log(`  Apple Wallet : ${s.apple ? 'signé (certificat propre)' : ww ? 'signé par WalletWallet' : 'démo (pass non signé)'}`)
    console.log(`  Google Wallet : ${s.google ? 'actif (compte propre)' : ww ? 'actif via WalletWallet' : 'démo (aperçu sans lien)'}`)
    console.log(`  Éditeur : ${adminEnabled() ? 'protégé par mot de passe' : 'NON protégé (ADMIN_PASSWORD absent)'}`)
    if (walletwalletEnabled()) {
      startWelcomeWatcher(getCard)
      console.log('  Bienvenue automatique : actif (vérification toutes les 20 s)')
    }
  })
}
