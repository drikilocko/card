// Designs de carte (pour l'instant : aucun ou « halo ») : illustration générée (SVG → PNG avec sharp) placées derrière la carte.
// Déterministes (mêmes couleurs → mêmes pixels) et gardées en mémoire. Chaque design reprend
// les couleurs de la carte (fond + texte) pour rester dans la marque.
//   strip   1125×369  bannière Apple (@3x) derrière le champ principal
//   poster  690×1010  fond de la carte entière
//   preview 1012×638  format carte bancaire (vignettes de l'éditeur)
import sharp from 'sharp'

export const DESIGN_KINDS = { strip: [1125, 369], poster: [690, 1010], preview: [1012, 638] }
export const PLACEMENTS = ['strip', 'poster']
const MAX_BYTES = 1_000_000   // limite WalletWallet

export const DESIGNS = [
  { id: 'none', name: 'Aucun' },
  { id: 'halo', name: 'Halo' },
]
export const DESIGN_IDS = DESIGNS.map(d => d.id)
export const listDesigns = () => DESIGNS.map(d => ({ ...d, placements: d.id === 'none' ? [] : [...PLACEMENTS] }))

/* ---------- Couleurs ---------- */
const HEX = /^#[0-9a-fA-F]{6}$/
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const rgbHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
function rgbHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function hslHex(h, s, l) {
  h = ((h % 360) + 360) % 360
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l)
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return rgbHex([f(0) * 255, f(8) * 255, f(4) * 255])
}
const mix = (a, b, t) => rgbHex(hexRgb(a).map((v, i) => v + (hexRgb(b)[i] - v) * t))

/** Palette de 3 couleurs vives assortie au fond : cyan → violet → rose sur un fond neutre / sombre. */
export function paletteFor(bg, fg) {
  const [h, s, l] = rgbHsl(hexRgb(bg))
  const light = l > 0.72
  if (s < 0.22 || l < 0.09) {
    return light ? ['#0891b2', '#7c3aed', '#db2777'] : ['#2ee6ff', '#8b5cff', '#ff4fa3']
  }
  const L = light ? 0.46 : l > 0.5 ? 0.82 : 0.66
  return [hslHex(h - 55, 0.95, L), hslHex(h, 0.9, L), hslHex(h + 55, 0.95, L)]
}
// Couleur le long de la palette, t ∈ [0, 1]
function along(pal, t) {
  t = Math.max(0, Math.min(1, t)) * (pal.length - 1)
  const i = Math.min(pal.length - 2, Math.floor(t))
  return mixHsl(pal[i], pal[i + 1], t - i)
}
// Mélange par la teinte (reste vif : cyan → violet ne passe pas par le gris)
function mixHsl(a, b, t) {
  const [h1, s1, l1] = rgbHsl(hexRgb(a)), [h2, s2, l2] = rgbHsl(hexRgb(b))
  let dh = h2 - h1
  if (dh > 180) dh -= 360
  if (dh < -180) dh += 360
  if (s1 < 0.05 || s2 < 0.05) return mix(a, b, t)
  return hslHex(h1 + dh * t, s1 + (s2 - s1) * t, l1 + (l2 - l1) * t)
}

/* ---------- Outils SVG ---------- */
const n1 = v => Math.round(v * 10) / 10
const svgDoc = (w, h, bg, body, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs><rect width="${w}" height="${h}" fill="${bg}"/>${body}</svg>`

/* ---------- Designs ---------- */
// Halo : grand arc de points ronds (trame) dont la taille et la couleur varient le long du dégradé.
const HALO_LAYOUT = {
  strip: { cx: 0.56, cy: 1.62, rm: 1.28, hw: 0.56, pitch: 1 / 78, u: 'h' },
  preview: { cx: 0.6, cy: 1.22, rm: 0.98, hw: 0.44, pitch: 1 / 70, u: 'h' },
  poster: { cx: 0.5, cy: 0.34, rm: 0.35, hw: 0.17, pitch: 1 / 46, u: 'w' },
}
function halo(w, h, pal, bg, fg, kind) {
  const L = HALO_LAYOUT[kind], U = L.u === 'h' ? h : w
  const cx = L.cx * w, cy = L.cy * h, rm = L.rm * U, hw = L.hw * U, d = L.pitch * w
  let dots = ''
  const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy))
  for (let r = d * 0.5, ring = 0; r < maxR; r += d, ring++) {
    const k = (r - rm) / hw
    const env = Math.exp(-k * k * 1.6)
    if (env < 0.035) continue
    const n = Math.max(6, Math.round((2 * Math.PI * r) / d))
    const off = (ring % 2) * 0.5
    for (let j = 0; j < n; j++) {
      const a = ((j + off) / n) * 2 * Math.PI
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a)
      if (x < -d || x > w + d || y < -d || y > h + d) continue
      const tx = x / w, ty = y / h
      const ripple = 0.78 + 0.22 * Math.sin(a * 5 + ring * 0.35)
      const rad = d * 0.5 * env * ripple
      if (rad < 0.45) continue
      const c = along(pal, tx * 0.85 + (1 - ty) * 0.1 + k * 0.08)
      dots += `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(rad)}" fill="${c}" fill-opacity="${n1(0.7 + 0.3 * env)}"/>`
    }
  }
  const glow = `<ellipse cx="${n1(cx)}" cy="${n1(cy)}" rx="${n1(rm + hw)}" ry="${n1(rm + hw)}" fill="url(#g)"/>`
  // halo doux derrière l'arc
  const defs = `<radialGradient id="g" cx="0.5" cy="0.5" r="0.5"><stop offset="${n1(Math.max(0, (rm - hw) / (rm + hw)) * 100) / 100}" stop-color="${pal[1]}" stop-opacity="0"/><stop offset="${n1(rm / (rm + hw) * 100) / 100}" stop-color="${pal[1]}" stop-opacity="0.22"/><stop offset="1" stop-color="${pal[1]}" stop-opacity="0"/></radialGradient>`
  return svgDoc(w, h, bg, glow + dots, defs)
}

function none(w, h, pal, bg) { return svgDoc(w, h, bg, '') }

const DRAW = { none, halo }

/* ---------- Rendu PNG (avec cache) ---------- */
async function encode(svg) {
  const img = sharp(Buffer.from(svg), { limitInputPixels: 4e7 })
  let png = await img.clone().png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
  if (png.length > MAX_BYTES * 0.95) png = await img.clone().png({ palette: true, quality: 92, dither: 0.6, compressionLevel: 9 }).toBuffer()
  if (png.length > MAX_BYTES * 0.95) png = await img.clone().png({ palette: true, colours: 128, dither: 0.4, compressionLevel: 9 }).toBuffer()
  return png
}

const cache = new Map()
const CACHE_MAX = 300
const colorOr = (v, def) => (HEX.test(v || '') ? v.toLowerCase() : def)

/** PNG (Buffer) d'un design. id ∈ DESIGN_IDS, kind ∈ strip|poster|preview, couleurs hex #rrggbb. */
export function renderDesign(id, kind, { background, foreground } = {}) {
  if (!DRAW[id]) throw Object.assign(new Error('Design inconnu.'), { status: 404 })
  if (!DESIGN_KINDS[kind]) throw Object.assign(new Error('Format inconnu (strip, poster ou preview).'), { status: 404 })
  const bg = colorOr(background, '#111111'), fg = colorOr(foreground, '#ffffff')
  const key = `${id}|${kind}|${bg}|${fg}`
  if (cache.has(key)) { const p = cache.get(key); cache.delete(key); cache.set(key, p); return p }
  const [w, h] = DESIGN_KINDS[kind]
  const p = encode(DRAW[id](w, h, paletteFor(bg, fg), bg, fg, kind))
  p.catch(() => cache.delete(key))
  cache.set(key, p)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  return p
}

/** Design actif d'une carte (null si aucun). */
export function cardDesign(card) {
  const d = card?.design
  if (!d || !DRAW[d.id] || d.id === 'none') return null
  return { id: d.id, placement: PLACEMENTS.includes(d.placement) ? d.placement : 'strip' }
}

/** Image du design de la carte en data URI PNG (WalletWallet), ou null. */
export async function designDataUri(card) {
  const d = cardDesign(card)
  if (!d) return null
  const png = await renderDesign(d.id, d.placement, card.colors)
  return { placement: d.placement, uri: 'data:image/png;base64,' + png.toString('base64') }
}

/** Images Apple Wallet (pass signé par nos soins) : strip.png @1x/@2x/@3x ou background.png. */
export async function applePassImages(card, style) {
  const d = cardDesign(card)
  if (!d) return {}
  if (d.placement === 'strip' && ['storeCard', 'coupon', 'eventTicket'].includes(style)) {
    const big = await renderDesign(d.id, 'strip', card.colors)
    const at = s => sharp(big).resize(375 * s, 123 * s, { fit: 'cover' }).png({ compressionLevel: 9 }).toBuffer()
    const [a, b] = await Promise.all([at(1), at(2)])
    return { 'strip.png': a, 'strip@2x.png': b, 'strip@3x.png': big }
  }
  if (d.placement === 'poster' && style === 'eventTicket') {
    const big = await renderDesign(d.id, 'poster', card.colors)
    const at = s => sharp(big).resize(180 * s, 220 * s, { fit: 'cover' }).png({ compressionLevel: 9 }).toBuffer()
    const [a, b] = await Promise.all([at(1), at(2)])
    return { 'background.png': a, 'background@2x.png': b }
  }
  return {}
}

