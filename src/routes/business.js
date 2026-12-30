// Côté commerçant (au comptoir) : ajouter / retirer des points et voir où la carte est installée.
// Monté par server.js : app.use(businessRouter), avant les gestionnaires 404 / erreurs.
import express from 'express'
import { getCard, saveCard } from '../store.js'
import { normalizeCard } from '../model.js'
import { walletwalletEnabled, syncWalletWallet, loadSerials } from '../walletwallet.js'

export const businessRouter = express.Router()

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const httpError = (status, message) => Object.assign(new Error(message), { status })
const MAX_DELTA = 100_000

async function loadCard(id) {
  if (!UUID.test(id)) throw httpError(400, 'Identifiant de carte invalide.')
  const card = await getCard(id)
  if (!card) throw httpError(404, 'Carte introuvable.')
  return card
}

// Une opération de points à la fois par carte (deux clics rapides ne s'écrasent pas)
const locks = new Map()
function withLock(id, fn) {
  const run = (locks.get(id) || Promise.resolve()).then(fn)
  const tail = run.catch(() => {})
  locks.set(id, tail)
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id) })
  return run
}

// Abonnés aux alertes web (module optionnel src/push.js) ; absent → 0
let pushModule
async function countPushSubscribers(cardId) {
  pushModule ??= import('../push.js').catch(() => null)
  try {
    const m = await pushModule
    const n = typeof m?.countSubscribers === 'function' ? await m.countSubscribers(cardId) : 0
    return Number.isFinite(Number(n)) ? Number(n) : 0
  } catch { return 0 }
}

// --- WalletWallet : état d'installation d'une carte (mis en cache 15 s par carte) ---
const WW_BASE = 'https://api.walletwallet.dev'
const STATUS_TTL = 15_000
const statusCache = new Map()   // cardId → { at, value }

async function wwGet(path) {
  const res = await fetch(`${WW_BASE}${path}`, {
    headers: { Authorization: `Bearer ${process.env.WALLETWALLET_API_KEY}` },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw httpError(502, `WalletWallet : erreur ${res.status}.`)
  return res.json()
}

async function walletInstallStatus(cardId) {
  const empty = { generated: false, appleDevices: 0, googleSaved: false, lastSeen: null }
  if (!process.env.WALLETWALLET_API_KEY) return empty
  const serial = (await loadSerials())[cardId]
  if (!serial) return empty
  const hit = statusCache.get(cardId)
  if (hit && Date.now() - hit.at < STATUS_TTL) return hit.value
  const info = await wwGet(`/api/passes/${encodeURIComponent(serial)}`)
  const devices = Array.isArray(info.devices) ? info.devices : []
  let googleSaved = info.googleSaved
  if (typeof googleSaved !== 'boolean') {
    // le détail ne le donne pas toujours : on le lit dans la liste
    const list = await wwGet('/api/passes?limit=100').catch(() => ({}))
    googleSaved = Boolean(list.passes?.find(p => p.serialNumber === serial)?.googleSaved)
  }
  const seen = devices.map(d => d.lastSeen || d.registeredAt).filter(Boolean).sort()
  const value = { generated: true, appleDevices: devices.length, googleSaved, lastSeen: seen.at(-1) || null }
  statusCache.set(cardId, { at: Date.now(), value })
  return value
}

businessRouter.use('/api/cards/:id', express.json({ limit: '16kb' }))

// Points : { delta } entier, solde jamais négatif. Le téléphone reçoit « Vous avez maintenant N points ».
businessRouter.post('/api/cards/:id/points', async (req, res) => {
  const delta = req.body?.delta
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_DELTA) {
    throw httpError(400, `La variation de points doit être un nombre entier non nul entre -${MAX_DELTA} et ${MAX_DELTA}.`)
  }
  const card = await withLock(req.params.id, async () => {
    const old = await loadCard(req.params.id)
    const points = (old.points ?? 0) + delta
    if (points < 0) throw httpError(400, `Solde insuffisant : la carte n'a que ${old.points ?? 0} point(s).`)
    const next = normalizeCard({ ...old, points }, { keepId: true })
    await saveCard(next)
    return next
  })
  let wallet = null
  if (walletwalletEnabled() && (await loadSerials())[card.id]) {
    try { wallet = await syncWalletWallet(card) } catch (e) { wallet = { error: e.message } }
  }
  res.json({ card, wallet })
})

// Où la carte est installée : iPhone, Google Wallet, alertes web
businessRouter.get('/api/cards/:id/wallet-status', async (req, res) => {
  const card = await loadCard(req.params.id)
  const [wallet, pushSubscribers] = await Promise.all([walletInstallStatus(card.id), countPushSubscribers(card.id)])
  res.set('Cache-Control', 'no-store').json({ ...wallet, pushSubscribers })
})
