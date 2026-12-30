// Google Wallet : carte « Generic pass » (genericClass / genericObject) + lien « Ajouter à Google Wallet ».
// Signature JWT RS256 avec node:crypto (pas de dépendance googleapis).
import { sign } from 'node:crypto'
import { normalizeBasePath, espaceUrl } from '../config.js'

const CLASS_SUFFIX = 'dreamcard_v1'
const BARCODE_TYPES = { QR: 'QR_CODE', PDF417: 'PDF_417', AZTEC: 'AZTEC', CODE128: 'CODE_128' }

// Les ids Google n'acceptent que [A-Za-z0-9._-]
const safeId = s => String(s).replace(/[^A-Za-z0-9._-]/g, '_')
const loc = value => ({ defaultValue: { language: 'fr', value: String(value) } })
const b64url = buf => Buffer.from(buf).toString('base64url')

/** Classe partagée par toutes les cartes (suffisant pour le MVP). */
export function buildGenericClass(card, googleCfg) {
  return { id: `${googleCfg.issuerId}.${CLASS_SUFFIX}` }
}

/** Objet de carte Google Wallet construit à partir du modèle commun. */
export function buildGenericObject(card, googleCfg, publicUrl = '') {
  const issuerId = googleCfg?.issuerId || 'DEMO_ISSUER'
  const obj = {
    id: `${issuerId}.${safeId(card.id)}`,
    classId: `${issuerId}.${CLASS_SUFFIX}`,
    state: 'ACTIVE',
    hexBackgroundColor: card.colors?.background || '#111111',
    cardTitle: loc(card.organization),
    header: loc(card.holderName || card.title),
    subheader: loc(card.title),
  }

  // Google télécharge le logo lui-même : il faut une URL https publique
  if (/^https:\/\//i.test(publicUrl || '')) {
    const base = publicUrl.replace(/\/+$/, '')
    obj.logo = {
      sourceUri: { uri: `${base}/api/cards/${card.id}/google-logo.png` },
      contentDescription: loc(card.organization),
    }
    // design de la carte : grande image (bannière) sous l'en-tête
    if (card.design?.id && card.design.id !== 'none') {
      const prefix = normalizeBasePath(process.env.BASE_PATH)
      obj.heroImage = {
        sourceUri: { uri: `${base}${prefix}/api/cards/${card.id}/design/strip.png` },
        contentDescription: loc(card.organization),
      }
    }
  }

  if (card.barcode?.message) {
    obj.barcode = {
      type: BARCODE_TYPES[card.barcode.format] || 'QR_CODE',
      value: card.barcode.message,
      alternateText: card.barcode.altText || '',
    }
  }

  // Modules de texte : ids uniques
  const modules = []
  if (card.points != null) modules.push({ id: 'points', header: 'Points', body: String(card.points) })
  if (card.memberId) modules.push({ id: 'member_id', header: 'N° membre', body: card.memberId })
  if (card.expires) modules.push({ id: 'expires', header: 'Expire le', body: card.expires.split('-').reverse().join('/') })
  ;(card.fields || []).forEach((f, i) => modules.push({ id: `field_${i}_${safeId(f.key)}`, header: f.label, body: f.value }))
  if (modules.length) obj.textModulesData = modules
  const uris = []
  if (espaceUrl(card.id)) uris.push({ id: 'espace', uri: espaceUrl(card.id), description: 'Mon espace' })
  if (card.portal?.url) uris.push({ id: 'portal', uri: card.portal.url, description: card.portal.label })
  if (uris.length) obj.linksModuleData = { uris }

  if (card.expires) obj.validTimeInterval = { end: { date: `${card.expires}T23:59:59Z` } }
  return obj
}

/** Lien « Ajouter à Google Wallet » signé, ou mode démo si la config manque. */
export function createSaveUrl(card, googleCfg, publicUrl) {
  const object = buildGenericObject(card, googleCfg, publicUrl)
  const sa = googleCfg?.serviceAccount
  if (!googleCfg?.issuerId || !sa?.private_key || !sa?.client_email) {
    return {
      url: null,
      demo: true,
      reason: "Mode démo : renseignez GOOGLE_ISSUER_ID (Google Pay & Wallet Console) et la clé JSON d'un compte de service Google Cloud avec l'API Google Wallet activée (GOOGLE_SA_JSON, par défaut certs/google-sa.json). Ajoutez l'e-mail du compte de service comme utilisateur de l'émetteur dans la console Wallet.",
      preview: object,
    }
  }

  const header = { alg: 'RS256', typ: 'JWT' }
  const claims = {
    iss: sa.client_email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(Date.now() / 1000),
    origins: [],
    payload: { genericClasses: [buildGenericClass(card, googleCfg)], genericObjects: [object] },
  }
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`
  const signature = sign('RSA-SHA256', Buffer.from(input), sa.private_key)
  const jwt = `${input}.${b64url(signature)}`
  return { url: `https://pay.google.com/gp/v/save/${jwt}`, demo: false }
}
