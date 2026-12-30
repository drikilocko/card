// Mot de passe de l'éditeur (espace commerçant). Les pages et liens CLIENTS restent publics.
// ADMIN_PASSWORD dans .env ; sans mot de passe, aucune protection (usage local uniquement).
import { timingSafeEqual } from 'node:crypto'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
// Routes API ouvertes aux clients (pages /c/:id et /espace/:id)
const PUBLIC_API = [
  ['GET', new RegExp(`^/api/cards/${UUID}$`)],
  ['GET', new RegExp(`^/api/cards/${UUID}/(apple\\.pkpass|google|google-logo\\.png)$`)],
  ['GET', /^\/api\/push\/key$/],
  ['GET', /^\/api\/designs(\/[a-z]+\/(strip|poster|preview)\.png)?$/],
  ['GET', new RegExp(`^/api/cards/${UUID}/design/(strip|poster|preview)\\.png$`)],
  ['POST', new RegExp(`^/api/cards/${UUID}/push/(subscribe|unsubscribe)$`)],
  ['POST', new RegExp(`^/api/cards/${UUID}/welcome-check$`)],
  // cron Vercel : protégé par son propre secret (CRON_SECRET), pas par le mot de passe
  ['GET', /^\/api\/cron\/welcome$/],
]

const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

export const adminEnabled = () => Boolean(process.env.ADMIN_PASSWORD)

function authorized(req) {
  const [type, value] = (req.headers.authorization || '').split(' ')
  if (type !== 'Basic' || !value) return false
  const pass = Buffer.from(value, 'base64').toString().split(':').slice(1).join(':')
  return same(pass, process.env.ADMIN_PASSWORD)
}

/** Middleware : protège l'éditeur (/ et /index.html) et toute l'API sauf les routes clients. */
export function requireAdmin(req, res, next) {
  if (!adminEnabled()) return next()
  const path = req.path
  const isEditor = path === '/' || path === '/index.html'
  const isApi = path.startsWith('/api/')
  const isPublicApi = PUBLIC_API.some(([m, re]) => m === req.method && re.test(path))
  if ((!isEditor && !isApi) || isPublicApi || authorized(req)) return next()
  res.set('WWW-Authenticate', 'Basic realm="Espace commerçant", charset="UTF-8"')
  if (isApi) return res.status(401).json({ error: 'Mot de passe requis.' })
  res.status(401).type('text/plain; charset=utf-8').send('Mot de passe requis.')
}
