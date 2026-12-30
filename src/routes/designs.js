// Designs de carte (illustrations derrière la carte) : liste et images PNG.
// Monté par server.js : app.use(designsRouter), avant le 404 de /api. Routes publiques (src/auth.js).
import express from 'express'
import { getCard } from '../store.js'
import { listDesigns, renderDesign, cardDesign, DESIGN_IDS, DESIGN_KINDS } from '../designs.js'

export const designsRouter = express.Router()

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX = /^#[0-9a-fA-F]{6}$/
const httpError = (status, message) => Object.assign(new Error(message), { status })

const sendPng = (res, png, maxAge) => res.type('png').set('Cache-Control', `public, max-age=${maxAge}`).send(png)

designsRouter.get('/api/designs', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').json(listDesigns())
})

// Aperçu d'un design avec des couleurs au choix : /api/designs/halo/preview.png?bg=%23111111&fg=%23ffffff
designsRouter.get('/api/designs/:id/:file', async (req, res) => {
  const { id, file } = req.params
  const kind = file.replace(/\.png$/, '')
  if (!DESIGN_IDS.includes(id) || !file.endsWith('.png') || !DESIGN_KINDS[kind]) throw httpError(404, 'Design introuvable.')
  const bg = String(req.query.bg || ''), fg = String(req.query.fg || '')
  if ((bg && !HEX.test(bg)) || (fg && !HEX.test(fg))) throw httpError(400, 'Couleur invalide (format #rrggbb).')
  sendPng(res, await renderDesign(id, kind, { background: bg || undefined, foreground: fg || undefined }), 86400)
})

// Image du design d'une carte (couleurs et design de la carte) : utilisée par Google Wallet
designsRouter.get('/api/cards/:id/design/:file', async (req, res) => {
  const { id, file } = req.params
  const kind = file.replace(/\.png$/, '')
  if (!file.endsWith('.png') || !DESIGN_KINDS[kind]) throw httpError(404, 'Image introuvable.')
  if (!UUID.test(id)) throw httpError(400, 'Identifiant de carte invalide.')
  const card = await getCard(id)
  if (!card) throw httpError(404, 'Carte introuvable.')
  const d = cardDesign(card)
  sendPng(res, await renderDesign(d?.id || 'none', kind, card.colors), 300)
})
