// WalletWallet (api.walletwallet.dev) : service qui SIGNE les cartes avec son propre certificat Apple.
// Permet d'avoir de vraies cartes Apple Wallet + un lien Google Wallet sans compte Apple Developer
// ni compte Google Wallet. Offre gratuite : 1 000 cartes/mois, sans couleur ni logo personnalisés
// (on choisit alors la couleur prédéfinie la plus proche). Activer : WALLETWALLET_API_KEY dans .env.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'

const BASE = process.env.WALLETWALLET_BASE_URL || 'https://api.walletwallet.dev'
const key = () => process.env.WALLETWALLET_API_KEY || ''
const pro = () => process.env.WALLETWALLET_PRO === '1'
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
export function toWalletWallet(card, message = `Bienvenue chez ${card.organization} !`) {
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
  if (pro()) {
    body.color = card.colors.background
    if (card.logoPng) body.logoURL = card.logoPng
  } else body.colorPreset = nearestPreset(card.colors.background)
  return body
}

// Cache : même carte, même contenu → on réutilise la carte déjà créée (pas de quota consommé).
// Les numéros de série sont gardés dans data/walletwallet.json pour pouvoir notifier après un redémarrage.
const SERIALS = resolve(import.meta.dirname, '..', 'data', 'walletwallet.json')
const cache = new Map()
const loadSerials = () => { try { return JSON.parse(readFileSync(SERIALS, 'utf8')) } catch { return {} } }
const saveSerial = (id, serial) => { const all = loadSerials(); all[id] = serial; mkdirSync(dirname(SERIALS), { recursive: true }); writeFileSync(SERIALS, JSON.stringify(all, null, 1)) }
const api = (path, method, body) => fetch(`${BASE}${path}`, {
  method, headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
})
const wwError = async res => {
  const data = await res.json().catch(() => ({}))
  const msg = { 401: 'clé WalletWallet refusée', 404: 'carte inconnue chez WalletWallet', 429: 'quota WalletWallet atteint ce mois-ci' }[res.status] || data.error || `erreur ${res.status}`
  return Object.assign(new Error(`WalletWallet : ${msg}.`), { status: 502 })
}

/** Crée (ou réutilise) la carte chez WalletWallet → { serialNumber, pkpass: Buffer, googleSaveUrl, shareUrl } */
export async function getWalletWalletPass(card) {
  if (!walletwalletEnabled()) throw Object.assign(new Error('WalletWallet non configuré (WALLETWALLET_API_KEY).'), { status: 503 })
  const body = toWalletWallet(card)
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const hit = cache.get(card.id)
  if (hit && hit.hash === hash) return hit.pass
  const res = await api('/api/passes', 'POST', body)
  if (!res.ok) throw await wwError(res)
  const data = await res.json()
  const pass = { serialNumber: data.serialNumber, pkpass: Buffer.from(data.applePass || '', 'base64'), googleSaveUrl: data.googleSaveUrl || null, shareUrl: data.shareUrl || null }
  cache.set(card.id, { hash, pass })
  saveSerial(card.id, pass.serialNumber)
  return pass
}

/** Envoie une notification : met à jour le champ « Message » de la carte déjà ajoutée au téléphone.
 *  → { serialNumber, notifiedDevices, unchanged } */
export async function notifyWalletWallet(card, message) {
  if (!walletwalletEnabled()) throw Object.assign(new Error('WalletWallet non configuré (WALLETWALLET_API_KEY).'), { status: 503 })
  const serial = loadSerials()[card.id]
  if (!serial) throw Object.assign(new Error("Cette carte n'a pas encore été générée : ouvrez d'abord son lien pour l'ajouter au téléphone."), { status: 409 })
  const res = await api(`/api/passes/${encodeURIComponent(serial)}`, 'PUT', toWalletWallet(card, message))
  if (!res.ok) throw await wwError(res)
  return res.json()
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
