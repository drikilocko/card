// WalletWallet (api.walletwallet.dev) : service qui SIGNE les cartes avec son propre certificat Apple.
// Permet d'avoir de vraies cartes Apple Wallet + un lien Google Wallet sans compte Apple Developer
// ni compte Google Wallet. Offre gratuite : 1 000 cartes/mois, sans couleur ni logo personnalisés
// (on choisit alors la couleur prédéfinie la plus proche). Activer : WALLETWALLET_API_KEY dans .env.
import { createHash } from 'node:crypto'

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
export function toWalletWallet(card) {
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

// Cache mémoire : même carte, même contenu → on réutilise la carte déjà créée (pas de quota consommé)
const cache = new Map()

/** Crée (ou réutilise) la carte chez WalletWallet → { serialNumber, pkpass: Buffer, googleSaveUrl, shareUrl } */
export async function getWalletWalletPass(card) {
  if (!walletwalletEnabled()) throw Object.assign(new Error('WalletWallet non configuré (WALLETWALLET_API_KEY).'), { status: 503 })
  const body = toWalletWallet(card)
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const hit = cache.get(card.id)
  if (hit && hit.hash === hash) return hit.pass
  const res = await fetch(`${BASE}/api/passes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = { 401: 'clé WalletWallet refusée', 429: 'quota WalletWallet atteint ce mois-ci' }[res.status] || data.error || `erreur ${res.status}`
    throw Object.assign(new Error(`WalletWallet : ${msg}.`), { status: 502 })
  }
  const pass = { serialNumber: data.serialNumber, pkpass: Buffer.from(data.applePass || '', 'base64'), googleSaveUrl: data.googleSaveUrl || null, shareUrl: data.shareUrl || null }
  cache.set(card.id, { hash, pass })
  return pass
}
