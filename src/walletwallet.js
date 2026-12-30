// WalletWallet (api.walletwallet.dev) : service qui SIGNE les cartes avec son propre certificat Apple.
// Permet d'avoir de vraies cartes Apple Wallet + un lien Google Wallet sans compte Apple Developer
// ni compte Google Wallet. Offre gratuite : 1 000 cartes/mois, sans couleur ni logo personnalisés
// (on choisit alors la couleur prédéfinie la plus proche). Activer : WALLETWALLET_API_KEY dans .env.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import sharp from 'sharp'

const BASE = process.env.WALLETWALLET_BASE_URL || 'https://api.walletwallet.dev'
const key = () => process.env.WALLETWALLET_API_KEY || ''
// Couleur et logo personnalisés : offre Pro (ou essai). Si WalletWallet les refuse, on repasse
// automatiquement en couleur prédéfinie sans logo.
let proRefused = process.env.WALLETWALLET_PRO === '0'
export const walletwalletEnabled = () => /^ww_(live|test)_/.test(key())

// Couleur prédéfinie la plus proche du fond choisi (offre gratuite)
const PRESETS = { dark: [17, 17, 17], blue: [30, 64, 175], green: [22, 101, 52], red: [185, 28, 28], purple: [107, 33, 168], orange: [194, 65, 12] }
export function nearestPreset(hex) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  if (Math.max(...rgb) < 70) return 'dark'
  let best = 'dark', dist = Infinity
  for (const [name, p] of Object.entries(PRESETS)) {
    const d = p.reduce((s, v, i) => s + (v - rgb[i]) ** 2, 0)
    if (d < dist) { dist = d; best = name }
  }
  return best
}

const FORMATS = { QR: 'QR', PDF417: 'PDF417', AZTEC: 'Aztec', CODE128: 'Code128' }

/** Carte (src/model.js) → corps de requête WalletWallet */
// message : texte du champ « Message » au dos ; le changer envoie une notification (changeMessage %@)
export function toWalletWallet(card, message = `Bienvenue chez ${card.organization} !`, { brand = !proRefused } = {}) {
  const days = card.expires ? Math.ceil((new Date(`${card.expires}T23:59:59Z`) - Date.now()) / 864e5) : null
  const body = {
    organizationName: card.organization,
    logoText: card.logoText,
    description: `${card.title} ${card.organization}`,
    barcodeValue: card.barcode.message,
    barcodeFormat: FORMATS[card.barcode.format] || 'QR',
    barcodeAltText: card.barcode.altText,
    headerFields: card.points != null ? [{ label: 'Points', value: String(card.points), changeMessage: 'Vous avez maintenant %@ points' }] : [],
    primaryFields: [{ label: card.organization, value: card.title }],
    secondaryFields: [
      card.holderName && { label: 'Membre', value: card.holderName },
      { label: 'N°', value: card.memberId },
      ...card.fields.slice(0, 2).map(f => ({ label: f.label, value: f.value })),
    ].filter(Boolean),
    backFields: [
      { label: 'Message', value: message, changeMessage: '%@' },
      ...(card.portal?.url ? [{ label: card.portal.label, value: card.portal.url }] : []),
      ...card.fields.slice(2).map(f => ({ label: f.label, value: f.value })),
    ],
  }
  if (days && days >= 1 && days <= 3650) body.expirationDays = days
  if (brand && card.locations?.length) body.locations = card.locations.map(l => ({ ...l, relevantText: card.nearbyText }))
  if (brand) {
    body.color = card.colors.background
    if (card.logoPng) body.logoURL = card.logoPng
  } else body.colorPreset = nearestPreset(card.colors.background)
  return body
}

// Registre des cartes WalletWallet (data/walletwallet.json) : id de carte → { serial, hash, message }.
// Une carte n'est créée qu'UNE fois chez WalletWallet ; ensuite on la met à jour (PUT) : le téléphone
// reçoit la nouvelle version et une notification pour chaque champ modifié (points, message).
const SERIALS = resolve(import.meta.dirname, '..', 'data', 'walletwallet.json')
const readAll = () => { try { return JSON.parse(readFileSync(SERIALS, 'utf8')) } catch { return {} } }
const writeAll = all => { mkdirSync(dirname(SERIALS), { recursive: true }); writeFileSync(SERIALS, JSON.stringify(all, null, 1)) }
const getEntry = id => { const e = readAll()[id]; return typeof e === 'string' ? { serial: e } : e || null }
const setEntry = (id, entry) => { const all = readAll(); all[id] = entry; writeAll(all) }
const dropEntry = id => { const all = readAll(); delete all[id]; writeAll(all) }
export const loadSerials = () => Object.fromEntries(Object.keys(readAll()).map(id => [id, getEntry(id).serial]))

const api = (path, method, body) => fetch(`${BASE}${path}`, {
  method, headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000),
})
const wwError = async res => {
  const data = await res.json().catch(() => ({}))
  const msg = { 401: 'clé WalletWallet refusée', 404: 'carte inconnue chez WalletWallet', 429: 'quota WalletWallet atteint ce mois-ci' }[res.status] || data.error || `erreur ${res.status}`
  return Object.assign(new Error(`WalletWallet : ${msg}.`), { status: 502 })
}
const hashOf = body => createHash('sha256').update(JSON.stringify(body)).digest('hex')
const ensureOn = () => { if (!walletwalletEnabled()) throw Object.assign(new Error('WalletWallet non configuré (WALLETWALLET_API_KEY).'), { status: 503 }) }

// Icône des notifications (écran verrouillé) : le logo centré sur la couleur de la carte, carré opaque.
const iconCache = new Map()
async function iconFor(card) {
  if (!card.logoPng) return null
  const k = card.colors.background + card.logoPng.length + card.logoPng.slice(-40)
  if (iconCache.has(k)) return iconCache.get(k)
  const logo = await sharp(Buffer.from(card.logoPng.split(',')[1], 'base64')).resize(84, 84, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  const png = await sharp({ create: { width: 120, height: 120, channels: 4, background: card.colors.background } })
    .composite([{ input: logo, gravity: 'center' }]).flatten({ background: card.colors.background }).png().toBuffer()
  const uri = 'data:image/png;base64,' + png.toString('base64')
  iconCache.set(k, uri)
  return uri
}

// Envoi avec repli : si la couleur/le logo sont refusés (fin de l'essai Pro), on renvoie sans.
async function send(path, method, card, message) {
  const icon = proRefused ? null : await iconFor(card)
  const build = () => { const b = toWalletWallet(card, message); if (icon && !proRefused) b.iconURL = icon; return b }
  let body = build()
  let res = await api(path, method, body)
  if (res.status === 400 && !proRefused) {
    const err = await res.clone().json().catch(() => ({}))
    if (/pro plan|only available/i.test(err.error || '')) {
      proRefused = true
      body = build()
      res = await api(path, method, body)
    }
  }
  if (!res.ok) throw await wwError(res)
  return { data: await res.json(), hash: hashOf(body) }
}

const passCache = new Map()   // serial → { hash, pkpass }

/** Carte pour le téléphone → { serialNumber, pkpass: Buffer, googleSaveUrl, shareUrl }.
 *  1re fois : création ; ensuite : même carte (même numéro de série), mise à jour si besoin. */
export async function getWalletWalletPass(card) {
  ensureOn()
  let entry = getEntry(card.id)
  if (!entry) {
    const message = `Bienvenue chez ${card.organization} !`
    const { data, hash } = await send('/api/passes', 'POST', card, message)
    entry = { serial: data.serialNumber, hash, message }
    setEntry(card.id, entry)
    const pkpass = Buffer.from(data.applePass || '', 'base64')
    passCache.set(entry.serial, { hash, pkpass })
    return { serialNumber: entry.serial, pkpass, googleSaveUrl: data.googleSaveUrl || null, shareUrl: data.shareUrl || null }
  }
  await syncWalletWallet(card)
  entry = getEntry(card.id)
  let cached = passCache.get(entry.serial)
  if (!cached || cached.hash !== entry.hash) {
    const r = await fetch(`${BASE}/p/${encodeURIComponent(entry.serial)}/apple.pkpass`, { signal: AbortSignal.timeout(20000) })
    if (!r.ok) throw await wwError(r)
    cached = { hash: entry.hash, pkpass: Buffer.from(await r.arrayBuffer()) }
    passCache.set(entry.serial, cached)
  }
  const info = await (await api(`/api/passes/${encodeURIComponent(entry.serial)}`, 'GET')).json().catch(() => ({}))
  return { serialNumber: entry.serial, pkpass: cached.pkpass, googleSaveUrl: info.googleSaveUrl || null, shareUrl: `https://pass.walletwallet.dev/p/${entry.serial}` }
}

/** Pousse la version actuelle de la carte vers les téléphones (points, nom, couleur…).
 *  message : nouveau texte du champ « Message » (→ notification). Sans message, on garde l'ancien.
 *  → { serialNumber, notifiedDevices, unchanged } ou null si la carte n'a jamais été générée. */
export async function syncWalletWallet(card, message) {
  ensureOn()
  const entry = getEntry(card.id)
  if (!entry) return null
  const msg = message ?? entry.message ?? `Bienvenue chez ${card.organization} !`
  const icon = proRefused ? null : await iconFor(card)
  const probe = toWalletWallet(card, msg); if (icon) probe.iconURL = icon
  if (!message && entry.hash && entry.hash === hashOf(probe)) return { serialNumber: entry.serial, notifiedDevices: 0, unchanged: true }
  const { data, hash } = await send(`/api/passes/${encodeURIComponent(entry.serial)}`, 'PUT', card, msg)
  setEntry(card.id, { serial: entry.serial, hash, message: msg })
  return data
}

/** Notification : nouveau message sur la carte déjà ajoutée au téléphone. */
export async function notifyWalletWallet(card, message) {
  const r = await syncWalletWallet(card, message)
  if (!r) throw Object.assign(new Error("Cette carte n'a pas encore été générée : ouvrez d'abord son lien pour l'ajouter au téléphone."), { status: 409 })
  return r
}

/** Supprime la carte chez WalletWallet : elle devient invalide sur les téléphones. */
export async function revokeWalletWallet(cardId) {
  ensureOn()
  const entry = getEntry(cardId)
  if (!entry) return false
  const res = await api(`/api/passes/${encodeURIComponent(entry.serial)}`, 'DELETE')
  if (!res.ok && res.status !== 404) throw await wwError(res)
  dropEntry(cardId)
  return true
}

// ---------------------------------------------------------------------------
// Bienvenue automatique : on surveille WalletWallet ; dès qu'un téléphone a enregistré
// une carte (iPhone inscrit ou Google Wallet sauvegardé), on lui envoie une notification.
const WELCOMED = resolve(import.meta.dirname, '..', 'data', 'welcomed.json')
const loadWelcomed = () => { try { return JSON.parse(readFileSync(WELCOMED, 'utf8')) } catch { return {} } }
const markWelcomed = serial => { const all = loadWelcomed(); all[serial] = new Date().toISOString(); mkdirSync(dirname(WELCOMED), { recursive: true }); writeFileSync(WELCOMED, JSON.stringify(all, null, 1)) }

export const welcomeMessage = card => process.env.WELCOME_MESSAGE?.replace('{org}', card.organization)
  || `Bienvenue chez ${card.organization} ! Votre carte est activée ✅`

/** Lance la surveillance. getCard(id) vient du store. Retourne une fonction d'arrêt. */
export function startWelcomeWatcher(getCard, { intervalMs = 20_000, settleMs = 15_000, log = console.log } = {}) {
  if (!walletwalletEnabled()) return () => {}
  const pending = new Set()
  const tick = async () => {
    try {
      const res = await fetch(`${BASE}/api/passes?limit=100`, { headers: { Authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(15000) })
      if (!res.ok) return
      const { passes = [] } = await res.json()
      const welcomed = loadWelcomed()
      const byCard = Object.entries(loadSerials())                 // [cardId, serial]
      for (const [cardId, serial] of byCard) {
        const p = passes.find(x => x.serialNumber === serial)
        if (!p || welcomed[serial] || pending.has(serial)) continue
        if (!(p.appleDevices > 0 || p.googleSaved)) continue
        pending.add(serial)
        // on laisse le téléphone finir son inscription avant d'envoyer
        setTimeout(async () => {
          try {
            const card = await getCard(cardId)
            if (!card) return
            const r = await notifyWalletWallet(card, welcomeMessage(card))
            markWelcomed(serial)
            log(`[bienvenue] ${card.organization} / ${card.holderName || card.memberId} → appareils notifiés : ${r.notifiedDevices}`)
          } catch (e) { log(`[bienvenue] échec : ${e.message}`) } finally { pending.delete(serial) }
        }, settleMs)
      }
    } catch { /* réseau : on réessaie au prochain tour */ }
  }
  const timer = setInterval(tick, intervalMs)
  tick()
  return () => clearInterval(timer)
}
