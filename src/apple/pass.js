// Construction d'un pass Apple Wallet (.pkpass) à partir d'une carte (voir src/model.js).
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { renderPassImages } from '../assets.js'
import { applePassImages } from '../designs.js'
import { loadAppleCredentials, signManifest } from './sign.js'
import { espaceUrl } from '../config.js'

// Type de carte → style de pass Apple
const STYLE = { loyalty: 'storeCard', membership: 'generic', event: 'eventTicket', coupon: 'coupon' }
const BARCODE = { QR: 'PKBarcodeFormatQR', PDF417: 'PKBarcodeFormatPDF417', AZTEC: 'PKBarcodeFormatAztec', CODE128: 'PKBarcodeFormatCode128' }

// "#rrggbb" → "rgb(r, g, b)" (format attendu par Apple)
const rgb = hex => {
  const n = parseInt(String(hex).slice(1), 16) || 0
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

/** Renvoie l'objet pass.json d'une carte. */
export function buildPassJson(card, appleCfg) {
  const primary = card.points != null
    ? [{ key: 'points', label: 'Points', value: card.points }]
    : [{ key: 'title', label: card.organization, value: card.title }]
  const secondary = []
  if (card.holderName) secondary.push({ key: 'holder', label: 'Membre', value: card.holderName })
  if (card.memberId) secondary.push({ key: 'member', label: 'N°', value: card.memberId })
  // Champs libres : clés préfixées pour rester uniques face aux clés fixes
  const auxiliary = (card.fields || []).map((f, i) => ({ key: `extra_${i}`, label: f.label, value: f.value }))
  if (card.expires) auxiliary.push({ key: 'expires', label: 'Expire', value: `${card.expires}T23:59:59Z`, dateStyle: 'PKDateStyleMedium', timeStyle: 'PKDateStyleNone' })
  const backFields = [{
    key: 'about', label: 'À propos',
    value: `${card.title} — ${card.organization}. Présentez le code-barres en caisse.`,
  }]
  if (card.portal?.url) backFields.unshift({
    key: 'portal', label: card.portal.label, value: card.portal.url,
    attributedValue: `<a href="${card.portal.url}">${card.portal.url.replace(/^https:\/\//, '').replace(/\/$/, '')}</a>`,
  })

  const espace = espaceUrl(card.id)
  if (espace) backFields.unshift({
    key: 'espace', label: 'Mon espace',  value: espace,
    attributedValue: `<a href="${espace}">Ouvrir mon espace client</a>`,
  })

  const barcode = {
    format: BARCODE[card.barcode?.format] || BARCODE.QR,
    message: card.barcode?.message || card.memberId || card.id,
    messageEncoding: 'iso-8859-1',
    altText: card.barcode?.altText || undefined,
  }

  const pass = {
    formatVersion: 1,
    passTypeIdentifier: appleCfg.passTypeIdentifier,
    teamIdentifier: appleCfg.teamIdentifier,
    serialNumber: card.id,
    organizationName: card.organization,
    description: `${card.title} ${card.organization}`,
    logoText: card.logoText,
    foregroundColor: rgb(card.colors.foreground),
    backgroundColor: rgb(card.colors.background),
    labelColor: rgb(card.colors.label),
    barcodes: [barcode],
    [STYLE[card.type] || 'storeCard']: {
      primaryFields: primary,
      secondaryFields: secondary,
      auxiliaryFields: auxiliary,
      backFields,
    },
  }
  // Proximité : la carte apparaît sur l'écran verrouillé près de l'entreprise
  if (card.locations?.length) pass.locations = card.locations.map(l => ({ ...l, relevantText: card.nearbyText }))
  if (card.expires) pass.expirationDate = new Date(`${card.expires}T23:59:59Z`).toISOString()
  return pass
}

const sha1 = buf => createHash('sha1').update(buf).digest('hex')

/** Fabrique le .pkpass (zip). Sans certificats : zip non signé (refusé par l'iPhone, mais inspectable). */
export async function buildPkpass(card, appleCfg) {
  const files = { 'pass.json': Buffer.from(JSON.stringify(buildPassJson(card, appleCfg), null, 2)) }
  Object.assign(files, await renderPassImages(card))
  // design de la carte : strip.png (bannière derrière le champ principal) ou background.png (billet)
  Object.assign(files, await applePassImages(card, STYLE[card.type] || 'storeCard'))

  // manifest.json : SHA-1 hex de chaque fichier du pass
  const manifest = Object.fromEntries(Object.entries(files).map(([name, buf]) => [name, sha1(buf)]))
  files['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2))

  // Signature PKCS#7 détachée du manifest, si les certificats sont présents
  const creds = loadAppleCredentials(appleCfg)
  if (creds) files.signature = signManifest(files['manifest.json'], creds)

  const zip = new JSZip()
  for (const [name, buf] of Object.entries(files)) zip.file(name, buf)
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  return { buffer, signed: Boolean(creds), files: Object.keys(files) }
}
