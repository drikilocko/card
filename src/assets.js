// Génération des images de carte (Apple Wallet + logo Google Wallet) avec sharp. Aucun cache.
import sharp from 'sharp'

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 }

// Échappe le texte injecté dans le SVG (entités XML).
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])

// Première lettre (compatible Unicode) de l'organisation, en majuscule.
const initial = (card) => (Array.from(String(card.organization || '').trim())[0] || '?').toUpperCase()

// Décode le logo importé (data URL PNG) en Buffer, ou null.
function logoBuffer(card) {
  if (typeof card.logoPng !== 'string') return null
  const m = card.logoPng.match(/^data:image\/png;base64,(.+)$/)
  return m ? Buffer.from(m[1], 'base64') : null
}

const svgToPng = (svg, w, h) => sharp(Buffer.from(svg)).resize(w, h).png().toBuffer()

// Lettre centrée (dy ≈ centrage vertical, plus fiable que dominant-baseline avec librsvg).
const letter = (cx, cy, size, fill, ch) =>
  `<text x="${cx}" y="${cy}" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold" font-size="${size}" fill="${esc(fill)}">${esc(ch)}</text>`

// Icône générée : carré arrondi couleur de fond + initiale.
function iconSvg(card, s) {
  const { background, foreground } = card.colors
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
<rect width="${s}" height="${s}" rx="${s * 0.22}" fill="${esc(background)}"/>${letter(s / 2, s / 2, s * 0.6, foreground, initial(card))}</svg>`
}

// Logo généré : fond transparent + petit monogramme rond (couleur label) à gauche ; Apple affiche logoText à côté.
function logoSvg(card, w, h) {
  const { background, label } = card.colors
  const r = h * 0.42
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<circle cx="${h / 2}" cy="${h / 2}" r="${r}" fill="${esc(label)}"/>${letter(h / 2, h / 2, r * 1.15, background, initial(card))}</svg>`
}

// Logo importé ajusté (contain) sur fond transparent.
const fitLogo = (buf, w, h) =>
  sharp(buf).resize(w, h, { fit: 'contain', background: TRANSPARENT }).png().toBuffer()

// Logo importé centré avec marge sur un carré couleur de fond.
async function paddedSquare(buf, s, bgHex, padRatio) {
  const inner = Math.max(1, Math.round(s * (1 - 2 * padRatio)))
  const fitted = await fitLogo(buf, inner, inner)
  const off = Math.floor((s - inner) / 2)
  return sharp({ create: { width: s, height: s, channels: 4, background: bgHex } })
    .composite([{ input: fitted, top: off, left: off }])
    .png().toBuffer()
}

/** Images Apple Wallet : icon(.png/@2x/@3x) 29/58/87 et logo(.png/@2x/@3x) 160x50/320x100/480x150. */
export async function renderPassImages(card) {
  const buf = logoBuffer(card)
  const out = {}
  for (const [scale, suffix] of [[1, ''], [2, '@2x'], [3, '@3x']]) {
    const s = 29 * scale, w = 160 * scale, h = 50 * scale
    out[`icon${suffix}.png`] = buf ? await paddedSquare(buf, s, card.colors.background, 0.12) : await svgToPng(iconSvg(card, s), s, s)
    out[`logo${suffix}.png`] = buf ? await fitLogo(buf, w, h) : await svgToPng(logoSvg(card, w, h), w, h)
  }
  return out
}

/** Logo Google Wallet 660x660 (Google le recadre en cercle : contenu gardé dans la zone centrale). */
export async function renderGoogleLogo(card) {
  const s = 660
  const buf = logoBuffer(card)
  if (buf) return paddedSquare(buf, s, card.colors.background, 0.2)
  const { background, foreground } = card.colors
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
<rect width="${s}" height="${s}" fill="${esc(background)}"/>${letter(s / 2, s / 2, s * 0.5, foreground, initial(card))}</svg>`
  return svgToPng(svg, s, s)
}
