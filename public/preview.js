// Aperçu visuel approximatif d'une carte Apple Wallet / Google Wallet.
// API : renderApple(container, card), renderGoogle(container, card).
// Aucun innerHTML avec des valeurs utilisateur : tout passe par textContent / attributs.

const STYLE_ID = 'wallet-preview-css'
const SVG_NS = 'http://www.w3.org/2000/svg'
const HEX = /^#[0-9a-fA-F]{6}$/
// Préfixe de l'app (ex. /cartes) : toutes les URLs sont BASE + '/api/…'
const BASE = (typeof document !== 'undefined' && document.querySelector('meta[name="app-base"]')?.content) || ''

const CSS = `
.wp-apple, .wp-google { box-sizing: border-box; font-family: -apple-system, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif; width: 100%; max-width: 340px; margin: 0 auto; overflow: hidden; position: relative; }
.wp-apple *, .wp-google * { box-sizing: border-box; }
.wp-apple { min-height: 476px; border-radius: 16px; background-size: cover; background-position: center; padding: 14px 16px 16px; display: flex; flex-direction: column; box-shadow: 0 10px 30px rgba(0,0,0,.25), inset 0 0 0 1px rgba(255,255,255,.06); }
.wp-a-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 40px; }
.wp-a-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
.wp-a-logo { width: 34px; height: 34px; border-radius: 8px; object-fit: contain; flex: none; }
.wp-mono { display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 15px; flex: none; }
.wp-a-logo.wp-mono { background: rgba(255,255,255,.14); }
.wp-a-logotext { font-size: 16px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wp-f { min-width: 0; }
.wp-f-label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wp-f-value { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wp-a-header { text-align: right; flex: none; max-width: 45%; }
.wp-a-header .wp-f-value { font-size: 17px; }
.wp-a-primary { margin-top: 18px; }
.wp-a-primary .wp-f-value { font-size: 30px; font-weight: 300; line-height: 1.15; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.wp-a-row { display: flex; gap: 14px; margin-top: 14px; }
.wp-a-row .wp-f { flex: 1 1 0; }
.wp-a-row .wp-f:last-child:not(:first-child) { text-align: right; }
.wp-spacer { flex: 1; }
.wp-code { background: #fff; color: #000; border-radius: 8px; padding: 10px 10px 6px; margin: 12px auto 0; text-align: center; display: flex; flex-direction: column; align-items: center; }
.wp-code svg { display: block; }
.wp-code-alt { font-size: 11px; margin-top: 4px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wp-code-note { font-size: 8px; color: #888; margin-top: 2px; text-transform: uppercase; letter-spacing: .05em; }
.wp-google { border-radius: 24px; padding: 18px 18px 20px; box-shadow: 0 6px 20px rgba(0,0,0,.2); }
.wp-g-top { display: flex; align-items: center; gap: 10px; }
.wp-g-logo { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; flex: none; background: #fff; }
.wp-g-logo.wp-mono { background: rgba(255,255,255,.9); color: #222; }
.wp-g-org { font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wp-g-sub { font-size: 13px; opacity: .85; margin-top: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.wp-g-header { font-size: 26px; font-weight: 400; line-height: 1.2; margin-top: 2px; overflow-wrap: anywhere; }
.wp-g-rows { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px; margin-top: 18px; }
.wp-g-rows .wp-f:nth-child(even) { text-align: right; }
.wp-g-rows .wp-f-label { text-transform: none; letter-spacing: 0; font-weight: 400; font-size: 12px; }
.wp-g-rows .wp-f-value { font-size: 15px; font-weight: 500; }
.wp-google .wp-code { border-radius: 14px; margin-top: 20px; padding: 14px 14px 8px; }
.wp-apple > * { position: relative; }
.wp-a-strip { margin: 12px -16px 0; padding: 10px 16px 12px; aspect-ratio: 375 / 123; background-size: cover; background-position: center; display: flex; flex-direction: column; justify-content: flex-end; }
.wp-a-strip .wp-a-primary { margin-top: 0; }
.wp-a-strip .wp-f-value, .wp-poster .wp-a-primary .wp-f-value { text-shadow: 0 1px 8px rgba(0,0,0,.35); }
.wp-g-hero { margin: 18px -18px -20px; aspect-ratio: 1125 / 369; background-size: cover; background-position: center; }
`

/** URL de l'image du design (mêmes couleurs que la carte), ou null. */
function designUrl(card, kind) {
  const d = card?.design
  if (!d || !d.id || d.id === 'none') return null
  const { bg, fg } = colorsOf(card)
  return `${BASE}/api/designs/${encodeURIComponent(d.id)}/${kind}.png?bg=${encodeURIComponent(bg)}&fg=${encodeURIComponent(fg)}`
}
const cssUrl = u => `url("${u.replace(/"/g, '%22')}")`

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const s = document.createElement('style')
  s.id = STYLE_ID
  s.textContent = CSS
  document.head.appendChild(s)
}

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null && text !== '') n.textContent = String(text)
  return n
}

const s = v => (v == null ? '' : String(v).trim())
const color = (v, def) => (HEX.test(v) ? v : def)

function colorsOf(card) {
  const c = card?.colors || {}
  return {
    bg: color(c.background, '#111111'),
    fg: color(c.foreground, '#ffffff'),
    label: color(c.label, '#9fc7b6'),
  }
}

function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s(iso))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s(iso)
}

function hasPoints(card) {
  return card && card.points != null && card.points !== '' && Number.isFinite(Number(card.points))
}

function extraFields(card) {
  return (Array.isArray(card?.fields) ? card.fields : [])
    .filter(f => f && s(f.label) && s(f.value)).slice(0, 4)
}

function field(label, value, labelColor) {
  const f = el('div', 'wp-f')
  const l = el('div', 'wp-f-label', label)
  l.style.color = labelColor
  if (!s(label)) l.textContent = '\u00a0'
  f.append(l, el('div', 'wp-f-value', s(value) || '\u00a0'))
  return f
}

function logo(card, cls) {
  const src = s(card?.logoPng)
  if (src.startsWith('data:image/png;base64,')) {
    const img = el('img', cls)
    img.alt = ''
    img.src = src
    return img
  }
  const name = s(card?.logoText) || s(card?.organization) || '?'
  const mono = el('div', `${cls} wp-mono`, name.charAt(0).toUpperCase())
  return mono
}

// --- Code-barres factice déterministe ---------------------------------------
function fnv1a(str) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}
function prng(seed) {
  let x = seed || 1
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296 }
}
function svg(w, h) {
  const n = document.createElementNS(SVG_NS, 'svg')
  n.setAttribute('viewBox', `0 0 ${w} ${h}`)
  n.setAttribute('shape-rendering', 'crispEdges')
  n.setAttribute('aria-hidden', 'true')
  return n
}
function rect(parent, x, y, w, h, fill = '#000') {
  const r = document.createElementNS(SVG_NS, 'rect')
  r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', h)
  r.setAttribute('fill', fill)
  parent.appendChild(r)
}

function matrixCode(message, size, aztec) {
  const N = 21
  const rnd = prng(fnv1a(message))
  const root = svg(N, N)
  root.setAttribute('width', size); root.setAttribute('height', size)
  const reserved = (x, y) => aztec
    ? Math.max(Math.abs(x - 10), Math.abs(y - 10)) <= 5
    : (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!reserved(x, y) && rnd() < 0.5) rect(root, x, y, 1, 1)
  }
  if (aztec) {
    // cible concentrique Aztec
    for (let r = 5; r >= 0; r--) rect(root, 10 - r, 10 - r, 2 * r + 1, 2 * r + 1, r % 2 ? '#000' : '#fff')
  } else {
    for (const [ox, oy] of [[0, 0], [N - 7, 0], [0, N - 7]]) {
      rect(root, ox, oy, 7, 7); rect(root, ox + 1, oy + 1, 5, 5, '#fff'); rect(root, ox + 2, oy + 2, 3, 3)
    }
  }
  return root
}

function linearCode(message, stacked) {
  const rnd = prng(fnv1a(message))
  const W = 100, H = stacked ? 30 : 40
  const root = svg(W, H)
  root.setAttribute('width', 220); root.setAttribute('height', stacked ? 66 : 70)
  root.setAttribute('preserveAspectRatio', 'none')
  if (stacked) {
    const rows = 6, rh = H / rows
    for (let r = 0; r < rows; r++) {
      let x = 0
      while (x < W) { const w = 1 + Math.floor(rnd() * 3); if (rnd() < 0.55) rect(root, x, r * rh, w, rh); x += w }
    }
  } else {
    let x = 2
    while (x < W - 2) { const w = 0.6 + Math.floor(rnd() * 3) * 0.6; if (rnd() < 0.6) rect(root, x, 0, w, H); x += w + 0.6 }
  }
  return root
}

function barcodeBox(card) {
  const b = card?.barcode || {}
  const message = s(b.message) || s(card?.memberId) || s(card?.id) || 'wallet'
  const format = ['QR', 'PDF417', 'AZTEC', 'CODE128'].includes(b.format) ? b.format : 'QR'
  const box = el('div', 'wp-code')
  box.setAttribute('role', 'img')
  box.setAttribute('aria-label', `Code ${format} (aperçu)`)
  if (format === 'QR' || format === 'AZTEC') box.appendChild(matrixCode(message, 120, format === 'AZTEC'))
  else box.appendChild(linearCode(message, format === 'PDF417'))
  const alt = s(b.altText) || s(card?.memberId)
  if (alt) box.appendChild(el('div', 'wp-code-alt', alt))
  box.appendChild(el('div', 'wp-code-note', `${format} — aperçu, non scannable`))
  return box
}

function prepare(container) {
  if (!container) throw new Error('renderPreview : conteneur manquant')
  ensureCss()
  container.replaceChildren()
}

// --- Apple Wallet ------------------------------------------------------------
export function renderApple(container, card = {}) {
  prepare(container)
  const { bg, fg, label } = colorsOf(card)
  const root = el('div', 'wp-apple')
  root.style.background = bg
  root.style.color = fg

  const top = el('div', 'wp-a-top')
  const brand = el('div', 'wp-a-brand')
  brand.append(logo(card, 'wp-a-logo'), el('div', 'wp-a-logotext', s(card.logoText) || s(card.organization)))
  top.appendChild(brand)
  if (hasPoints(card)) {
    const h = field('Points', String(Number(card.points)), label)
    h.classList.add('wp-a-header')
    top.appendChild(h)
  }
  root.appendChild(top)

  const primary = field(s(card.organization) && s(card.title) ? s(card.organization) : '', s(card.title) || 'Carte', label)
  primary.classList.add('wp-a-primary')
  // Design : bannière derrière le champ principal (strip) ou fond de toute la carte (poster), comme Wallet
  const placement = card?.design?.placement === 'poster' ? 'poster' : 'strip'
  const art = designUrl(card, placement)
  if (art && placement === 'poster') {
    root.classList.add('wp-poster')
    root.style.backgroundImage = cssUrl(art)
    root.appendChild(primary)
  } else if (art) {
    const strip = el('div', 'wp-a-strip')
    strip.style.backgroundImage = cssUrl(art)
    strip.appendChild(primary)
    root.appendChild(strip)
  } else root.appendChild(primary)

  const secondary = []
  if (s(card.holderName)) secondary.push(['Membre', card.holderName])
  if (s(card.memberId)) secondary.push(['N°', card.memberId])
  if (secondary.length) {
    const row = el('div', 'wp-a-row')
    for (const [l, v] of secondary) row.appendChild(field(l, v, label))
    root.appendChild(row)
  }

  const aux = extraFields(card).map(f => [f.label, f.value])
  if (s(card.expires)) aux.push(['Expire', formatDate(card.expires)])
  for (let i = 0; i < aux.length; i += 2) {
    const row = el('div', 'wp-a-row')
    for (const [l, v] of aux.slice(i, i + 2)) row.appendChild(field(l, v, label))
    root.appendChild(row)
  }

  root.appendChild(el('div', 'wp-spacer'))
  root.appendChild(barcodeBox(card))
  container.appendChild(root)
  return root
}

// --- Google Wallet (style pass générique) ------------------------------------
export function renderGoogle(container, card = {}) {
  prepare(container)
  const { bg, fg, label } = colorsOf(card)
  const root = el('div', 'wp-google')
  root.style.background = bg
  root.style.color = fg

  const top = el('div', 'wp-g-top')
  top.append(logo(card, 'wp-g-logo'), el('div', 'wp-g-org', s(card.organization) || s(card.logoText)))
  root.appendChild(top)

  const holder = s(card.holderName)
  const title = s(card.title) || 'Carte'
  root.appendChild(el('div', 'wp-g-sub', holder ? title : s(card.organization)))
  root.appendChild(el('div', 'wp-g-header', holder || title))

  const rows = []
  if (hasPoints(card)) rows.push(['Points', String(Number(card.points))])
  if (s(card.memberId)) rows.push(['N° membre', card.memberId])
  if (s(card.expires)) rows.push(['Expire', formatDate(card.expires)])
  for (const f of extraFields(card)) rows.push([f.label, f.value])
  if (rows.length) {
    const grid = el('div', 'wp-g-rows')
    for (const [l, v] of rows) grid.appendChild(field(l, v, label))
    root.appendChild(grid)
  }

  root.appendChild(barcodeBox(card))
  // Google Wallet : le design devient la grande image (heroImage) en bas de la carte
  const hero = designUrl(card, 'strip')
  if (hero) {
    const h = el('div', 'wp-g-hero')
    h.style.backgroundImage = cssUrl(hero)
    root.appendChild(h)
  }
  container.appendChild(root)
  return root
}
