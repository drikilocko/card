// Pages HTML envoyées par le serveur : on y ajoute <meta name="app-base" content="BASE"> (lu par le
// JavaScript des pages pour préfixer ses appels) et on préfixe les liens absolus src="/…" / href="/…"
// quand l'app est servie sous un préfixe (ex. /cartes derrière le portfolio).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from './config.js'

export const PUBLIC_DIR = resolve(import.meta.dirname, '..', 'public')
const cache = new Map()
const read = file => {
  if (config.serverless && cache.has(file)) return cache.get(file)
  const s = readFileSync(resolve(PUBLIC_DIR, file), 'utf8')
  if (config.serverless) cache.set(file, s)
  return s
}
const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** HTML de public/<file> préparé pour le préfixe base ('' ou '/cartes'). */
export function renderHtml(file, base = '') {
  let html = read(file)
  if (base) {
    html = html.replace(/(\s(?:src|href|action)\s*=\s*["'])\/(?!\/)/gi, (m, attr, i, all) =>
      all.startsWith(base + '/', i + m.length - 1) ? m : `${attr}${base}/`)
  }
  const meta = `<meta name="app-base" content="${escAttr(base)}">`
  if (/<meta\s+name=["']app-base["'][^>]*>/i.test(html)) return html.replace(/<meta\s+name=["']app-base["'][^>]*>/i, meta)
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, h => `${h}\n  ${meta}`) : meta + html
}

/** Préfixe de la requête en cours : posé par src/app.js ('' si l'URL est appelée sans préfixe). */
export const baseOf = res => res.locals?.base ?? ''

/** Envoie public/<file> avec la balise app-base. */
export function sendHtml(res, file) {
  res.type('html').set('Cache-Control', 'no-cache').send(renderHtml(file, baseOf(res)))
}
