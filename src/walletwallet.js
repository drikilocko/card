// WalletWallet (api.walletwallet.dev) : service qui SIGNE les cartes avec son propre certificat Apple.
// Permet d'avoir de vraies cartes Apple Wallet + un lien Google Wallet sans compte Apple Developer
// ni compte Google Wallet. Offre gratuite : 1 000 cartes/mois, sans couleur ni logo personnalisés
// (on choisit alors la couleur prédéfinie la plus proche). Activer : WALLETWALLET_API_KEY dans .env.
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { designDataUri } from './designs.js'
import { kv } from './kv.js'
import { espaceUrl } from './config.js'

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
export function toWalletWallet(card, message = `Bienvenue chez ${card.organization} !`, { brand = !proRefused, design = null } = {}) {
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
      ...(espaceUrl(card.id) ? [{ label: 'Mon espace', value: espaceUrl(card.id) }] : []),
      ...(card.portal?.url ? [{ label: card.portal.label, value: card.portal.url }] : []),
      ...card.fields.slice(2).map(f => ({ label: f.label, value: f.value })),
    ],
  }
  if (days && days >= 1 && days <= 3650) body.expirationDays = days
  if (brand && card.locations?.length) body.locations = card.locations.map(l => ({ ...l, relevantText: card.nearbyText }))
  if (brand) {
    body.color = card.colors.background
    if (card.logoPng) body.logoURL = card.logoPng
    // design (illustration) : champ Pro, abandonné comme la couleur et le logo si refusé
    if (design?.uri) body[design.placement === 'poster' ? 'backgroundURL' : 'stripURL'] = design.uri
  } else body.colorPreset = nearestPreset(card.colors.background)
  return body
}

// Registre des cartes WalletWallet (data/walletwallet.json) : id de carte → { serial, hash, message }.
// Une carte n'est créée qu'UNE fois chez WalletWallet ; ensuite on la met à jour (PUT) : le téléphone
// reçoit la nouvelle version et une notification pour chaque champ modifié (points, message).
// Stocké via src/kv.js, table « walletwallet » (local : data/walletwallet.json ; en ligne : Redis).
const asEntry = e => typeof e === 'string' ? { serial: e } : e || null
const getEntry = async id => asEntry(await kv.hget('walletwallet', id))
const setEntry = (id, entry) => kv.hset('walletwallet', id, entry)
const dropEntry = id => kv.hdel('walletwallet', id)
/** { cardId: serial } de toutes les cartes déjà créées chez WalletWallet (asynchrone). */
export const loadSerials = async () => Object.fromEntries(Object.entries(await kv.hgetall('walletwallet')).map(([id, e]) => [id, asEntry(e)?.serial]).filter(([, s]) => s))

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
  const design = proRefused ? null : await designDataUri(card)
  const build = () => { const b = toWalletWallet(card, message, { design: proRefused ? null : design }); if (icon && !proRefused) b.iconURL = icon; return b }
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
  let entry = await getEntry(card.id)
  if (!entry) {
    const message = `Bienvenue chez ${card.organization} !`
    const { data, hash } = await send('/api/passes', 'POST', card, message)
    entry = { serial: data.serialNumber, hash, message }
    await setEntry(card.id, entry)
    const pkpass = Buffer.from(data.applePass || '', 'base64')
    passCache.set(entry.serial, { hash, pkpass })
    return { serialNumber: entry.serial, pkpass, googleSaveUrl: data.googleSaveUrl || null, shareUrl: data.shareUrl || null }
  }
  await syncWalletWallet(card)
  entry = await getEntry(card.id)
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
  const entry = await getEntry(card.id)
  if (!entry) return null
  const msg = message ?? entry.message ?? `Bienvenue chez ${card.organization} !`
  const icon = proRefused ? null : await iconFor(card)
  const probe = toWalletWallet(card, msg, { design: proRefused ? null : await designDataUri(card) }); if (icon) probe.iconURL = icon
  if (!message && entry.hash && entry.hash === hashOf(probe)) return { serialNumber: entry.serial, notifiedDevices: 0, unchanged: true }
  const { data, hash } = await send(`/api/passes/${encodeURIComponent(entry.serial)}`, 'PUT', card, msg)
  await setEntry(card.id, { serial: entry.serial, hash, message: msg })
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
  const entry = await getEntry(cardId)
  if (!entry) return false
  const res = await api(`/api/passes/${encodeURIComponent(entry.serial)}`, 'DELETE')
  if (!res.ok && res.status !== 404) throw await wwError(res)
  await dropEntry(cardId)
  return true
}

// ---------------------------------------------------------------------------
// Bienvenue automatique : dès qu'un téléphone a enregistré une carte (iPhone inscrit ou Google
// Wallet sauvegardé), on lui envoie UNE notification de bienvenue. Trois déclencheurs possibles :
//  - checkWelcome(card) : appelé par la page client (POST /api/cards/:id/welcome-check), sans tâche de fond ;
//  - runWelcomeRound(getCard) : un tour sur toutes les cartes (cron en ligne) ;
//  - startWelcomeWatcher(getCard) : surveillance toutes les 20 s (serveur local permanent).
// Table « welcomed » (src/kv.js) : serial → { at, devices } (anciennes valeurs : date ISO).
const WELCOMED = 'welcomed'

export const welcomeMessage = card => process.env.WELCOME_MESSAGE?.replace('{org}', card.organization)
  || `Bienvenue chez ${card.organization} ! Votre carte est activée ✅`

const listPasses = async () => {
  const res = await api('/api/passes?limit=100', 'GET')
  if (!res.ok) throw await wwError(res)
  return (await res.json()).passes || []
}

/** Installation d'une carte d'après WalletWallet → { devices, appleDevices, googleSaved, lastRegisteredAt }. */
async function passInstall(serial) {
  const res = await api(`/api/passes/${encodeURIComponent(serial)}`, 'GET')
  if (!res.ok) throw await wwError(res)
  const info = await res.json().catch(() => ({}))
  const list = Array.isArray(info.devices) ? info.devices : []
  const appleDevices = list.length || Number(info.appleDevices) || 0
  let googleSaved = info.googleSaved
  if (typeof googleSaved !== 'boolean') {
    const p = (await listPasses().catch(() => [])).find(x => x.serialNumber === serial)
    googleSaved = Boolean(p?.googleSaved)
  }
  const lastRegisteredAt = list.map(d => d.registeredAt).filter(Boolean).sort().at(-1) || null
  return { devices: appleDevices + (googleSaved ? 1 : 0), appleDevices, googleSaved, lastRegisteredAt }
}

/** Envoie la bienvenue une seule fois (réservation atomique du serial) ; null si déjà envoyée. */
async function sendWelcome(card, serial, devices = 0) {
  if (!await kv.hsetnx(WELCOMED, serial, { at: new Date().toISOString(), devices, pending: true })) return null
  try {
    const r = await notifyWalletWallet(card, welcomeMessage(card))
    await kv.hset(WELCOMED, serial, { at: new Date().toISOString(), devices, notifiedDevices: r?.notifiedDevices ?? 0 })
    return r
  } catch (e) { await kv.hdel(WELCOMED, serial).catch(() => {}); throw e }
}

const lastCheck = new Map() // cardId → { at, run } : un seul vrai appel WalletWallet par intervalle
/**
 * La carte est-elle installée ? Si oui (et l'inscription du téléphone terminée depuis settleMs),
 * envoie la bienvenue une fois. Limité à un appel WalletWallet par carte toutes les minIntervalMs.
 * @returns {Promise<{done:boolean, devices:number, waiting?:boolean}>}
 */
export function checkWelcome(card, { settleMs = 15_000, minIntervalMs = 8_000 } = {}) {
  const hit = lastCheck.get(card.id)
  if (hit && Date.now() - hit.at < minIntervalMs) return hit.run
  const run = (async () => {
    if (!walletwalletEnabled()) return { done: false, devices: 0 }
    const entry = await getEntry(card.id)
    if (!entry?.serial) return { done: false, devices: 0 }
    const prev = await kv.hget(WELCOMED, entry.serial)
    if (prev) return { done: true, devices: Number(prev.devices) || 0 }
    const info = await passInstall(entry.serial)
    if (!info.devices) return { done: false, devices: 0 }
    if (info.lastRegisteredAt && Date.now() - Date.parse(info.lastRegisteredAt) < settleMs) return { done: false, devices: info.devices, waiting: true }
    await sendWelcome(card, entry.serial, info.devices)
    return { done: true, devices: info.devices }
  })()
  lastCheck.set(card.id, { at: Date.now(), run })
  run.catch(() => lastCheck.delete(card.id))
  if (lastCheck.size > 5000) lastCheck.delete(lastCheck.keys().next().value)
  return run
}
export function _resetWelcomeForTests() { lastCheck.clear() }

/** Un tour sur toutes les cartes non encore accueillies (cron). → { checked, sent } */
export async function runWelcomeRound(getCard, { log = console.log } = {}) {
  if (!walletwalletEnabled()) return { checked: 0, sent: 0 }
  const [passes, serials, welcomed] = await Promise.all([listPasses(), loadSerials(), kv.hgetall(WELCOMED)])
  let checked = 0, sent = 0
  for (const [cardId, serial] of Object.entries(serials)) {
    if (welcomed[serial]) continue
    const p = passes.find(x => x.serialNumber === serial)
    checked++
    if (!p || !(p.appleDevices > 0 || p.googleSaved)) continue
    try {
      const card = await getCard(cardId)
      if (card && await sendWelcome(card, serial, (p.appleDevices || 0) + (p.googleSaved ? 1 : 0))) { sent++; log(`[bienvenue] ${card.organization} / ${card.holderName || card.memberId}`) }
    } catch (e) { log(`[bienvenue] échec : ${e.message}`) }
  }
  return { checked, sent }
}

/** Lance la surveillance (serveur local permanent). getCard(id) vient du store. Retourne une fonction d'arrêt. */
export function startWelcomeWatcher(getCard, { intervalMs = 20_000, settleMs = 15_000, log = console.log } = {}) {
  if (!walletwalletEnabled()) return () => {}
  const pending = new Set()
  const tick = async () => {
    try {
      const [passes, serials, welcomed] = await Promise.all([listPasses(), loadSerials(), kv.hgetall(WELCOMED)])
      for (const [cardId, serial] of Object.entries(serials)) {
        const p = passes.find(x => x.serialNumber === serial)
        if (!p || welcomed[serial] || pending.has(serial)) continue
        if (!(p.appleDevices > 0 || p.googleSaved)) continue
        pending.add(serial)
        // on laisse le téléphone finir son inscription avant d'envoyer
        setTimeout(async () => {
          try {
            const card = await getCard(cardId)
            if (!card) return
            const r = await sendWelcome(card, serial, (p.appleDevices || 0) + (p.googleSaved ? 1 : 0))
            if (r) log(`[bienvenue] ${card.organization} / ${card.holderName || card.memberId} → appareils notifiés : ${r.notifiedDevices}`)
          } catch (e) { log(`[bienvenue] échec : ${e.message}`) } finally { pending.delete(serial) }
        }, settleMs)
      }
    } catch { /* réseau : on réessaie au prochain tour */ }
  }
  const timer = setInterval(tick, intervalMs)
  tick()
  return () => clearInterval(timer)
}
