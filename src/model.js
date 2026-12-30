// Modèle commun d'une carte. Tous les modules (Apple, Google, aperçu, serveur) lisent CET objet.
import { randomUUID } from 'node:crypto'
import { DESIGN_IDS, PLACEMENTS } from './designs.js'

export const CARD_TYPES = ['loyalty', 'membership', 'event', 'coupon']
export const DEFAULT_PORTAL = 'https://www.dreamyyspace.com'
export const BARCODE_FORMATS = ['QR', 'PDF417', 'AZTEC', 'CODE128']

/**
 * @typedef {Object} Card
 * @property {string} id            uuid, sert aussi de numéro de série Apple / id d'objet Google
 * @property {'loyalty'|'membership'|'event'|'coupon'} type
 * @property {string} organization  nom de l'entreprise (ex. "Dreamspace")
 * @property {string} logoText      texte à côté du logo (court)
 * @property {string} title         intitulé de la carte (ex. "Carte fidélité")
 * @property {string} holderName    nom du porteur
 * @property {string} memberId      numéro de membre
 * @property {number|null} points   solde de points (null = pas de points)
 * @property {string|null} expires  date ISO AAAA-MM-JJ ou null
 * @property {{background:string, foreground:string, label:string}} colors  hex #rrggbb
 * @property {{format:'QR'|'PDF417'|'AZTEC'|'CODE128', message:string, altText:string}} barcode
 * @property {{key:string,label:string,value:string}[]} fields  champs supplémentaires (max 4)
 * @property {{url:string,label:string}} portal  lien du site ouvert depuis la carte
 * @property {{latitude:number,longitude:number}[]} locations  adresses de l'entreprise (10 max)
 * @property {string} nearbyText  texte affiché quand le client est à proximité
 * @property {string|null} logoPng   logo optionnel en data URL PNG (base64)
 * @property {{id:string, placement:'strip'|'poster'}} design  illustration derrière la carte (src/designs.js)
 * @property {string} createdAt
 */

const HEX = /^#[0-9a-fA-F]{6}$/
const str = (v, max, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def)

/** Valide et normalise une entrée (formulaire, JSON). Lève une Error avec message français si invalide. */
export function normalizeCard(input = {}, { keepId = false } = {}) {
  const errors = []
  const type = CARD_TYPES.includes(input.type) ? input.type : 'loyalty'
  const organization = str(input.organization, 40)
  if (!organization) errors.push("Le nom de l'entreprise est obligatoire.")
  const holderName = str(input.holderName, 40)
  const memberId = str(input.memberId, 32) || Math.random().toString().slice(2, 12)
  const c = input.colors || {}
  const colors = {
    background: HEX.test(c.background) ? c.background : '#111111',
    foreground: HEX.test(c.foreground) ? c.foreground : '#ffffff',
    label: HEX.test(c.label) ? c.label : '#9fc7b6',
  }
  const b = input.barcode || {}
  const barcode = {
    format: BARCODE_FORMATS.includes(b.format) ? b.format : 'QR',
    message: str(b.message, 200) || memberId,
    altText: str(b.altText, 40) || memberId,
  }
  let points = input.points === '' || input.points == null ? null : Number(input.points)
  if (points != null && (!Number.isFinite(points) || points < 0)) { errors.push('Les points doivent être un nombre positif.'); points = null }
  const expires = typeof input.expires === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.expires) ? input.expires : null
  const fields = (Array.isArray(input.fields) ? input.fields : []).slice(0, 4)
    .map((f, i) => ({ key: `f${i}`, label: str(f?.label, 24), value: str(f?.value, 40) }))
    .filter(f => f.label && f.value)
  const p = input.portal || {}
  let portalUrl = str(p.url, 300) || DEFAULT_PORTAL
  try { const u = new URL(portalUrl); if (u.protocol !== 'https:') throw 0; portalUrl = u.href } catch { errors.push('Le lien du site doit commencer par https://.') }
  const portal = { url: portalUrl, label: str(p.label, 30) || 'Notre site' }
  // Adresses : tableau [{latitude, longitude}] ou texte « lat, lng » (une adresse par ligne, copié de Google Maps)
  const rawLoc = Array.isArray(input.locations) ? input.locations
    : typeof input.locations === 'string' ? input.locations.split(/\n+/).map(l => { const [a, b] = l.split(/[,;\s]+/).filter(Boolean).map(Number); return { latitude: a, longitude: b } }) : []
  const locations = rawLoc.slice(0, 10).map(l => ({ latitude: Number(l?.latitude), longitude: Number(l?.longitude) }))
    .filter(l => Number.isFinite(l.latitude) && Number.isFinite(l.longitude) && Math.abs(l.latitude) <= 90 && Math.abs(l.longitude) <= 180 && !(l.latitude === 0 && l.longitude === 0))
  const nearbyText = str(input.nearbyText, 120) || (locations.length ? `Vous êtes près de ${organization || 'nous'} : montrez votre carte !` : '')
  let logoPng = null
  if (typeof input.logoPng === 'string' && input.logoPng.startsWith('data:image/png;base64,')) {
    if (input.logoPng.length > 700_000) errors.push('Le logo est trop lourd (500 Ko max).')
    else logoPng = input.logoPng
  }
  const d = input.design && typeof input.design === 'object' ? input.design : {}
  const design = {
    id: DESIGN_IDS.includes(d.id) ? d.id : 'none',
    placement: PLACEMENTS.includes(d.placement) ? d.placement : 'strip',
  }
  if (errors.length) { const e = new Error(errors.join(' ')); e.status = 400; throw e }
  return {
    id: keepId && typeof input.id === 'string' && /^[0-9a-f-]{36}$/.test(input.id) ? input.id : randomUUID(),
    type, organization,
    logoText: str(input.logoText, 24) || organization,
    title: str(input.title, 40) || ({ loyalty: 'Carte fidélité', membership: 'Carte membre', event: 'Billet', coupon: 'Coupon' })[type],
    holderName, memberId, points, expires, colors, barcode, fields, portal, locations, nearbyText, logoPng, design,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
  }
}

export const demoCard = () => normalizeCard({
  type: 'loyalty', organization: 'Dreamspace', logoText: 'Dreamspace', title: 'Carte fidélité',
  holderName: 'Ama Mensah', memberId: 'DS-000123', points: 240, expires: '2027-12-31',
  colors: { background: '#0f1412', foreground: '#f5f3ef', label: '#9fc7b6' },
  barcode: { format: 'QR', message: 'DS-000123' },
  fields: [{ label: 'Niveau', value: 'Or' }, { label: 'Ville', value: 'Lomé' }],
  design: { id: 'halo', placement: 'strip' },
})
