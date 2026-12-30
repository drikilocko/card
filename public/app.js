// Interface : formulaire, aperçu en direct, création et liste des cartes.
const $ = (sel, root = document) => root.querySelector(sel)
// Préfixe de l'app (ex. /cartes en ligne) posé par le serveur : toutes les URLs sont BASE + '/…'
const BASE = document.querySelector('meta[name="app-base"]')?.content || ''
const form = $('#card-form')
const MAX_FIELDS = 4
const MAX_LOGO = 500 * 1024

const state = {
  editingId: null,
  logoPng: null,
  status: { apple: false, google: false },
  googleResult: null,
  currentId: null,
  cards: new Map(),
  design: { id: 'none', placement: 'strip' },
  designs: [],
}

let preview = null
const previewReady = import(BASE + '/preview.js')
  .then(m => { preview = m })
  .catch(err => { console.warn('Aperçu indisponible :', err) })

/* ---------- API ---------- */
// url : chemin de l'app ('/api/…'), préfixé ici par BASE
async function api(method, url, body) {
  url = BASE + url
  const opts = { method, headers: { Accept: 'application/json' } }
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json'
    opts.body = JSON.stringify(body)
  }
  let res
  try { res = await fetch(url, opts) } catch { throw new Error('Serveur injoignable. Vérifiez que l’application tourne (npm start).') }
  if (res.status === 204) return null
  let data = null
  try { data = await res.json() } catch { /* réponse non JSON */ }
  if (!res.ok) throw new Error(data?.error || `Erreur ${res.status}`)
  return data
}

/* ---------- Messages ---------- */
const alertBox = $('#alert')
function showAlert(message, kind = 'error') {
  alertBox.className = kind === 'info' ? 'alert info' : 'alert'
  alertBox.replaceChildren()
  const span = document.createElement('span')
  span.textContent = message
  const close = document.createElement('button')
  close.type = 'button'
  close.setAttribute('aria-label', 'Fermer le message')
  close.textContent = '×'
  close.addEventListener('click', () => { alertBox.hidden = true })
  alertBox.append(span, close)
  alertBox.hidden = false
  if (kind === 'info') setTimeout(() => { if (span.isConnected) alertBox.hidden = true }, 4000)
}
const hideAlert = () => { alertBox.hidden = true }

/* ---------- Champs supplémentaires ---------- */
const fieldsBox = $('#fields')
const addFieldBtn = $('#add-field')
function addFieldRow(label = '', value = '') {
  if (fieldsBox.children.length >= MAX_FIELDS) return
  const n = fieldsBox.children.length + 1
  const row = document.createElement('div')
  row.className = 'field-row'
  row.innerHTML = `
    <input data-f="label" maxlength="24" placeholder="Libellé (ex. Niveau)">
    <input data-f="value" maxlength="40" placeholder="Valeur (ex. Or)">
    <button type="button" class="icon-btn" title="Supprimer ce champ">×</button>`
  const [l, v, del] = row.children
  l.value = label; v.value = value
  l.setAttribute('aria-label', `Libellé du champ ${n}`)
  v.setAttribute('aria-label', `Valeur du champ ${n}`)
  del.setAttribute('aria-label', `Supprimer le champ ${n}`)
  del.addEventListener('click', () => { row.remove(); syncFieldsUi(); schedulePreview() })
  fieldsBox.append(row)
  syncFieldsUi()
  return row
}
function syncFieldsUi() {
  addFieldBtn.disabled = fieldsBox.children.length >= MAX_FIELDS
  addFieldBtn.hidden = fieldsBox.children.length >= MAX_FIELDS
}
addFieldBtn.addEventListener('click', () => { addFieldRow()?.querySelector('input').focus(); schedulePreview() })

/* ---------- Logo ---------- */
const logoInput = $('#logo'), logoThumb = $('#logo-thumb'), logoClear = $('#logo-clear'), logoError = $('#logo-error')
function setLogo(dataUrl) {
  state.logoPng = dataUrl || null
  logoThumb.hidden = !state.logoPng
  logoClear.hidden = !state.logoPng
  if (state.logoPng) logoThumb.src = state.logoPng
  else logoThumb.removeAttribute('src')
}
function logoErr(msg) {
  logoError.textContent = msg || ''
  logoError.hidden = !msg
  logoInput.setAttribute('aria-invalid', msg ? 'true' : 'false')
}
logoInput.addEventListener('change', () => {
  const file = logoInput.files?.[0]
  logoErr('')
  if (!file) return
  if (file.type !== 'image/png' && !/\.png$/i.test(file.name)) { logoInput.value = ''; return logoErr('Le logo doit être une image PNG.') }
  if (file.size > MAX_LOGO) { logoInput.value = ''; return logoErr(`Logo trop lourd (${Math.round(file.size / 1024)} Ko). 500 Ko maximum.`) }
  const reader = new FileReader()
  reader.onload = () => {
    const url = String(reader.result)
    if (!url.startsWith('data:image/png;base64,')) { logoInput.value = ''; return logoErr('Fichier PNG invalide.') }
    setLogo(url); schedulePreview()
  }
  reader.onerror = () => logoErr('Impossible de lire le fichier.')
  reader.readAsDataURL(file)
})
logoClear.addEventListener('click', () => { logoInput.value = ''; logoErr(''); setLogo(null); schedulePreview() })

/* ---------- Points : interrupteur ---------- */
const pointsOn = $('#points-on'), pointsRow = $('#points-row')
function syncPointsUi() {
  pointsRow.hidden = !pointsOn.checked
  pointsOn.setAttribute('aria-checked', String(pointsOn.checked))
}
pointsOn.addEventListener('change', () => {
  if (pointsOn.checked && form.elements.points.value === '') form.elements.points.value = '0'
  syncPointsUi()
})

/* ---------- Design (illustration derrière la carte) ---------- */
const picker = $('#design-picker'), placementBox = $('#design-placement')
const placementBtns = [...placementBox.querySelectorAll('[role=radio]')]
const DEFAULT_DESIGNS = [{ id: 'none', name: 'Aucun' }, { id: 'halo', name: 'Halo' }]
const thumbUrl = id => `${BASE}/api/designs/${encodeURIComponent(id)}/preview.png?bg=${encodeURIComponent(form.elements.bg.value)}&fg=${encodeURIComponent(form.elements.fg.value)}`

function buildPicker(list) {
  state.designs = list
  picker.replaceChildren(...list.map(d => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'design-tile'
    b.dataset.id = d.id
    b.setAttribute('role', 'radio')
    const thumb = document.createElement('span')
    thumb.className = 'design-thumb'
    const img = document.createElement('img')
    img.alt = ''
    img.decoding = 'async'
    img.loading = 'lazy'
    img.addEventListener('load', () => img.classList.add('loaded'))
    const check = document.createElement('span')
    check.className = 'design-check'
    thumb.append(img, check)
    const name = document.createElement('span')
    name.className = 'design-name'
    name.textContent = d.name
    b.append(thumb, name)
    b.addEventListener('click', () => { setDesign({ ...state.design, id: d.id }); schedulePreview(0) })
    return b
  }))
  refreshThumbs()
  syncDesignUi()
}
function refreshThumbs() {
  for (const tile of picker.children) {
    const thumb = tile.querySelector('.design-thumb'), img = tile.querySelector('img')
    thumb.style.backgroundColor = form.elements.bg.value
    const src = thumbUrl(tile.dataset.id)
    if (img.getAttribute('src') !== src) { img.classList.remove('loaded'); img.src = src }
  }
}
let thumbTimer = null
const scheduleThumbs = () => { clearTimeout(thumbTimer); thumbTimer = setTimeout(refreshThumbs, 350) }
form.elements.bg.addEventListener('change', scheduleThumbs)
form.elements.fg.addEventListener('change', scheduleThumbs)

function setDesign(d) {
  const ids = state.designs.map(x => x.id)
  state.design = {
    id: ids.includes(d?.id) ? d.id : 'none',
    placement: d?.placement === 'poster' ? 'poster' : 'strip',
  }
  syncDesignUi()
}
function syncDesignUi() {
  let selected = null
  for (const tile of picker.children) {
    const on = tile.dataset.id === state.design.id
    tile.setAttribute('aria-checked', String(on))
    tile.tabIndex = on ? 0 : -1
    if (on) selected = tile
  }
  if (!selected && picker.firstElementChild) picker.firstElementChild.tabIndex = 0
  const off = state.design.id === 'none'
  for (const b of placementBtns) {
    const on = b.dataset.placement === state.design.placement
    b.setAttribute('aria-checked', String(on))
    b.tabIndex = on ? 0 : -1
    b.disabled = off
  }
}
// Clavier : flèches dans les groupes radio (vignettes et emplacement)
function radioKeys(group, items, pick) {
  group.addEventListener('keydown', e => {
    const list = items(), i = list.indexOf(document.activeElement)
    if (i < 0) return
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const next = list[(i + step + list.length) % list.length]
    next.focus(); pick(next)
  })
}
radioKeys(picker, () => [...picker.children], t => t.click())
radioKeys(placementBox, () => placementBtns, b => b.click())
for (const b of placementBtns) {
  b.addEventListener('click', () => { setDesign({ ...state.design, placement: b.dataset.placement }); schedulePreview(0) })
}
const designsReady = api('GET', '/api/designs')
  .then(list => buildPicker(Array.isArray(list) && list.length ? list : DEFAULT_DESIGNS))
  .catch(() => buildPicker(DEFAULT_DESIGNS))

/* ---------- Formulaire <-> carte ---------- */
const TITLES = { loyalty: 'Carte fidélité', membership: 'Carte membre', event: 'Billet', coupon: 'Coupon' }

function readForm() {
  const f = form.elements
  const v = name => f[name].value.trim()
  const fields = [...fieldsBox.children].map(row => ({
    label: row.querySelector('[data-f=label]').value.trim(),
    value: row.querySelector('[data-f=value]').value.trim(),
  })).filter(x => x.label && x.value)
  return {
    type: f.type.value,
    organization: v('organization'),
    logoText: v('logoText'),
    title: v('title'),
    holderName: v('holderName'),
    memberId: v('memberId'),
    points: !pointsOn.checked || v('points') === '' ? null : Number(v('points')),
    expires: v('expires') || null,
    colors: { background: f.bg.value, foreground: f.fg.value, label: f.lb.value },
    barcode: { format: f.barcodeFormat.value, message: v('barcodeMessage') },
    fields,
    locations: v('locations'),
    nearbyText: v('nearbyText'),
    portal: { url: v('portalUrl') || 'https://www.dreamyyspace.com', label: v('portalLabel') || 'Notre site' },
    logoPng: state.logoPng,
    design: { ...state.design },
  }
}

/** Carte « telle qu'elle sera » pour l'aperçu (mêmes valeurs par défaut que le serveur). */
function previewCard() {
  const c = readForm()
  const memberId = c.memberId || '0000000000'
  return {
    ...c,
    id: state.editingId || 'apercu',
    organization: c.organization || 'Votre entreprise',
    logoText: c.logoText || c.organization || 'Votre entreprise',
    title: c.title || TITLES[c.type],
    memberId,
    points: Number.isFinite(c.points) ? c.points : null,
    barcode: { ...c.barcode, message: c.barcode.message || memberId, altText: memberId },
    fields: c.fields.map((x, i) => ({ key: `f${i}`, ...x })),
  }
}

function fillForm(card = {}) {
  const f = form.elements
  f.type.value = card.type || 'loyalty'
  f.organization.value = card.organization || ''
  f.logoText.value = card.logoText || ''
  f.title.value = card.title || ''
  f.portalUrl.value = card.portal?.url || 'https://www.dreamyyspace.com/'
  f.portalLabel.value = card.portal?.label || 'Notre site'
  f.locations.value = (card.locations || []).map(l => `${l.latitude}, ${l.longitude}`).join('\n')
  f.nearbyText.value = card.locations?.length ? card.nearbyText || '' : ''
  f.holderName.value = card.holderName || ''
  f.memberId.value = card.memberId || ''
  f.points.value = card.points ?? ''
  pointsOn.checked = card.points != null
  syncPointsUi()
  f.expires.value = card.expires || ''
  f.bg.value = card.colors?.background || '#111111'
  f.fg.value = card.colors?.foreground || '#ffffff'
  f.lb.value = card.colors?.label || '#9fc7b6'
  f.barcodeFormat.value = card.barcode?.format || 'QR'
  f.barcodeMessage.value = card.barcode?.message && card.barcode.message !== card.memberId ? card.barcode.message : ''
  fieldsBox.replaceChildren()
  ;(card.fields || []).slice(0, MAX_FIELDS).forEach(x => addFieldRow(x.label, x.value))
  syncFieldsUi()
  logoInput.value = ''; logoErr('')
  setLogo(card.logoPng)
  setDesign(card.design)
  refreshThumbs()
  f.organization.removeAttribute('aria-invalid')
  schedulePreview(0)
}

/* ---------- Aperçu ---------- */
const pvApple = $('#pv-apple'), pvGoogle = $('#pv-google')
function fallback(container, card, platform) {
  const box = document.createElement('div')
  box.className = 'pv-fallback'
  box.style.background = card.colors.background
  box.style.color = card.colors.foreground
  const h = document.createElement('strong')
  h.textContent = `${card.logoText} · ${card.title}`
  const p = document.createElement('p')
  p.style.margin = '.25rem 0 0'; p.style.opacity = '.75'
  p.textContent = `Aperçu ${platform} indisponible, résumé de la carte :`
  const dl = document.createElement('dl')
  const rows = [['Porteur', card.holderName], ['N° membre', card.memberId], ['Points', card.points], ['Expire', card.expires], ...card.fields.map(x => [x.label, x.value])]
  for (const [k, val] of rows) {
    if (val == null || val === '') continue
    const dt = document.createElement('dt'); dt.textContent = k
    const dd = document.createElement('dd'); dd.textContent = String(val)
    dl.append(dt, dd)
  }
  box.append(h, p, dl)
  container.replaceChildren(box)
}
function renderPreview() {
  const card = previewCard()
  const run = (fn, el, label) => {
    if (typeof fn !== 'function') return fallback(el, card, label)
    try { fn(el, card) } catch (err) { console.warn(err); fallback(el, card, label) }
  }
  run(preview?.renderApple, pvApple, 'Apple Wallet')
  run(preview?.renderGoogle, pvGoogle, 'Google Wallet')
}
let pvTimer = null
function schedulePreview(delay = 60) {
  clearTimeout(pvTimer)
  pvTimer = setTimeout(() => previewReady.then(renderPreview), delay)
}
form.addEventListener('input', () => schedulePreview())
form.addEventListener('change', () => schedulePreview())

/* ---------- Onglets (clavier : flèches, Début, Fin) ---------- */
const tabs = [$('#tab-apple'), $('#tab-google')]
function selectTab(tab) {
  for (const t of tabs) {
    const on = t === tab
    t.setAttribute('aria-selected', String(on))
    t.tabIndex = on ? 0 : -1
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on
  }
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t))
  t.addEventListener('keydown', e => {
    let j = null
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') j = 0
    else if (e.key === 'End') j = tabs.length - 1
    if (j != null) { e.preventDefault(); selectTab(tabs[j]); tabs[j].focus() }
  })
})

/* ---------- Statut ---------- */
async function loadStatus() {
  const box = $('#status')
  try {
    const s = await api('GET', '/api/status')
    state.status = { apple: Boolean(s?.apple), google: Boolean(s?.google) }
  } catch (err) {
    box.textContent = 'Statut indisponible : ' + err.message
    return
  }
  const pill = (ok, okText, demoText) => {
    const el = document.createElement('span')
    el.className = 'pill ' + (ok ? 'ok' : 'demo')
    el.textContent = ok ? okText : demoText
    return el
  }
  box.replaceChildren(
    pill(state.status.apple, 'Apple : signé', 'Apple : mode démo (certificat Apple manquant)'),
    pill(state.status.google, 'Google : actif', 'Google : mode démo (compte Google Wallet manquant)'),
  )
  updateAppleLabel()
}

/* ---------- Résultat ---------- */
const result = $('#result'), btnApple = $('#btn-apple'), btnGoogle = $('#btn-google')
const googleMsg = $('#google-msg'), googleJson = $('#google-json')

function updateAppleLabel() {
  $('#btn-apple-label').textContent = state.status.apple ? 'Ajouter à Apple Wallet' : 'Télécharger le .pkpass (non signé, démo)'
}

function showResult(card) {
  state.currentId = card.id
  state.googleResult = null
  $('#result-name').textContent = `${card.organization} · ${card.title}${card.holderName ? ' · ' + card.holderName : ''}`
  btnApple.href = `${BASE}/api/cards/${encodeURIComponent(card.id)}/apple.pkpass`
  const shareUrl = `${location.origin}${BASE}/c/${encodeURIComponent(card.id)}`
  $('#share-url').value = shareUrl
  $('#share-qr').src = `${BASE}/c/${encodeURIComponent(card.id)}/qr.svg`
  updateAppleLabel()
  $('#result-manage').replaceChildren(managePanel(card))
  googleMsg.hidden = true
  googleJson.hidden = true
  googleJson.open = false
  result.hidden = false
  result.focus({ preventScroll: true })
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  // Pré-charge le lien Google pour pouvoir l'ouvrir directement au clic (évite le blocage des popups).
  fetchGoogle(card.id).catch(() => {})
}

async function fetchGoogle(id) {
  const data = await api('GET', `/api/cards/${encodeURIComponent(id)}/google`)
  if (state.currentId === id) state.googleResult = data
  return data
}

function showGoogleDemo(data) {
  googleMsg.textContent = data?.reason || 'Lien Google Wallet indisponible.'
  googleMsg.hidden = false
  const json = data?.preview ?? data
  if (json) {
    googleJson.querySelector('pre').textContent = JSON.stringify(json, null, 2)
    googleJson.hidden = false
  }
}

btnGoogle.addEventListener('click', async () => {
  if (!state.currentId) return
  let data = state.googleResult
  if (!data) {
    btnGoogle.setAttribute('aria-busy', 'true')
    try { data = await fetchGoogle(state.currentId) } catch (err) { showAlert(err.message); return } finally { btnGoogle.removeAttribute('aria-busy') }
  }
  if (data?.url) {
    const w = window.open(data.url, '_blank', 'noopener')
    if (!w) location.href = data.url
  } else {
    showGoogleDemo(data)
  }
})

/* ---------- Création / modification ---------- */
const submitBtn = $('#submit')
function setEditing(card) {
  state.editingId = card?.id || null
  $('#edit-banner').hidden = !card
  $('#edit-name').textContent = card ? `${card.organization} · ${card.title}` : ''
  submitBtn.textContent = card ? 'Enregistrer les modifications' : 'Créer la carte'
  $('#form-title').textContent = card ? 'Modifier la carte' : 'Créer une carte'
}

form.addEventListener('submit', async e => {
  e.preventDefault()
  hideAlert()
  const data = readForm()
  const org = form.elements.organization
  if (!data.organization) {
    org.setAttribute('aria-invalid', 'true')
    org.focus()
    return showAlert("Le nom de l'entreprise est obligatoire.")
  }
  org.removeAttribute('aria-invalid')
  if (data.points != null && (!Number.isFinite(data.points) || data.points < 0)) {
    form.elements.points.focus()
    return showAlert('Les points doivent être un nombre positif.')
  }
  submitBtn.disabled = true
  const wasEditing = state.editingId
  try {
    const card = wasEditing
      ? await api('PUT', `/api/cards/${encodeURIComponent(wasEditing)}`, data)
      : await api('POST', '/api/cards', data)
    setEditing(card)
    showResult(card)
    showAlert(wasEditing ? 'Carte mise à jour.' : 'Carte créée.', 'info')
    loadCards()
  } catch (err) {
    showAlert(err.message)
  } finally {
    submitBtn.disabled = false
  }
})

$('#cancel-edit').addEventListener('click', () => { setEditing(null); result.hidden = true; loadDemo() })
$('#reset-demo').addEventListener('click', () => { setEditing(null); result.hidden = true; loadDemo() })

/* ---------- Liste « Mes cartes » ---------- */
const list = $('#cards'), empty = $('#cards-empty'), noMatch = $('#cards-nomatch')
const searchInput = $('#cards-search'), countEl = $('#cards-count')
const openPanels = new Set()   // cartes dont le panneau « Gérer » est ouvert (conservé au rechargement)
const fold = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const newestFirst = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))

async function loadCards() {
  let cards
  try { cards = await api('GET', '/api/cards') } catch (err) { showAlert('Liste des cartes : ' + err.message); return }
  cards = (Array.isArray(cards) ? cards : []).sort(newestFirst)
  state.cards = new Map(cards.map(c => [c.id, c]))
  for (const id of openPanels) if (!state.cards.has(id)) openPanels.delete(id)
  empty.hidden = cards.length > 0
  list.replaceChildren(...cards.map(cardItem))
  applyFilter()
}

function applyFilter() {
  const q = fold(searchInput.value.trim())
  let shown = 0
  for (const li of list.children) {
    const ok = !q || li.dataset.search.includes(q)
    li.hidden = !ok
    if (ok) shown++
  }
  const total = list.children.length
  countEl.textContent = total ? (q ? `(${shown} sur ${total})` : `(${total})`) : ''
  noMatch.hidden = !(q && total && !shown)
  noMatch.textContent = noMatch.hidden ? '' : `Aucune carte ne correspond à « ${searchInput.value.trim()} ».`
}
searchInput.addEventListener('input', applyFilter)
searchInput.addEventListener('keydown', e => { if (e.key === 'Escape' && searchInput.value) { searchInput.value = ''; applyFilter() } })

const metaText = card => [card.holderName ? card.organization : '', card.memberId && `n° ${card.memberId}`, card.points != null && `${card.points} pt${card.points > 1 ? 's' : ''}`].filter(Boolean).join(' · ')

function cardItem(card) {
  const id = card.id
  const current = () => state.cards.get(id) || card
  const li = document.createElement('li')
  li.dataset.id = id
  li.dataset.search = fold([card.organization, card.title, card.holderName, card.memberId].join(' '))
  const row = document.createElement('div')
  row.className = 'card-row'
  const sw = document.createElement('span')
  sw.className = 'swatch'
  sw.style.background = card.colors?.background || '#111'
  if (card.design?.id && card.design.id !== 'none') sw.style.backgroundImage = `url("${BASE}/api/designs/${encodeURIComponent(card.design.id)}/preview.png?bg=${encodeURIComponent(card.colors?.background || '#111111')}&fg=${encodeURIComponent(card.colors?.foreground || '#ffffff')}")`
  sw.style.backgroundSize = 'cover'
  const info = document.createElement('div')
  info.className = 'card-info'
  const t = document.createElement('strong')
  t.textContent = card.holderName || `${card.organization} · ${card.title}`
  const s = document.createElement('span')
  s.className = 'card-meta'
  s.textContent = metaText(card)
  info.append(t, s)

  const panelId = `manage-${id}`
  const manage = btn('Gérer', `Gérer la carte de ${card.holderName || card.organization} : points, notification`)
  manage.classList.remove('ghost')
  manage.classList.add('primary', 'manage-toggle')
  manage.setAttribute('aria-expanded', 'false')
  manage.setAttribute('aria-controls', panelId)

  const actions = document.createElement('div')
  actions.className = 'card-actions'
  const open = btn('Lien', `Afficher le lien et les boutons Wallet pour ${card.organization}`)
  open.addEventListener('click', () => showResult(current()))
  const edit = btn('Modifier', `Modifier la carte ${card.organization}`)
  edit.addEventListener('click', () => {
    const c = current()
    hideAlert()
    fillForm(c)
    setEditing(c)
    showResult(c)
    form.elements.organization.focus()
    form.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
  const del = btn('Supprimer', `Supprimer la carte ${card.organization}`)
  del.classList.add('danger')
  del.addEventListener('click', async () => {
    const c = current()
    if (!confirm(`Supprimer la carte « ${c.organization} · ${c.title}${c.holderName ? ' · ' + c.holderName : ''} » ?`)) return
    try {
      await api('DELETE', `/api/cards/${encodeURIComponent(id)}`)
      if (state.editingId === id) setEditing(null)
      if (state.currentId === id) { result.hidden = true; state.currentId = null }
      openPanels.delete(id)
      showAlert('Carte supprimée.', 'info')
      loadCards()
    } catch (err) { showAlert(err.message) }
  })
  const more = make('p', 'muted small panel-more', 'Autres actions')
  actions.prepend(more)
  actions.append(open, edit, del)
  row.append(sw, info, manage)

  const panel = document.createElement('div')
  panel.className = 'card-panel'
  panel.id = panelId
  panel.setAttribute('role', 'region')
  panel.setAttribute('aria-label', `Gérer la carte de ${card.holderName || card.organization}`)
  panel.hidden = true

  const setOpen = on => {
    manage.setAttribute('aria-expanded', String(on))
    manage.textContent = on ? 'Fermer' : 'Gérer'
    li.classList.toggle('open', on)
    panel.hidden = !on
    if (on) {
      panel.replaceChildren(managePanel(current()), actions)
      openPanels.add(id)
    } else {
      panel.replaceChildren()
      openPanels.delete(id)
    }
  }
  manage.addEventListener('click', () => {
    const on = manage.getAttribute('aria-expanded') !== 'true'
    setOpen(on)
    if (on) panel.querySelector('.pts-plus')?.focus({ preventScroll: true })
  })
  li.append(row, panel)
  if (openPanels.has(id)) setOpen(true)
  return li
}
function btn(text, label) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'btn ghost small'
  b.textContent = text
  b.setAttribute('aria-label', label)
  return b
}
$('#refresh').addEventListener('click', loadCards)

/* ---------- Gérer une carte : points, notification, état sur les téléphones ---------- */
const TEMPLATES = ['Votre commande est prête ✅', '−10 % ce week-end 🎉', 'Rappel : votre rendez-vous demain', 'Merci pour votre visite !']
const STEPS = [1, 5, 10]
const managers = new Set()   // panneaux affichés : mis à jour ensemble quand une carte change
let uidSeq = 0
const uid = p => `${p}-${++uidSeq}`
const plural = (n, word) => `${n} ${word}${Math.abs(n) > 1 ? 's' : ''}`

function make(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = String(text)
  return n
}

/** Une carte a changé (points) : liste, panneaux ouverts et formulaire en cours restent cohérents. */
function cardChanged(card) {
  state.cards.set(card.id, card)
  for (const m of managers) {
    if (!m.root.isConnected) managers.delete(m)
    else if (m.id === card.id) m.update(card)
  }
  const li = [...list.children].find(x => x.dataset.id === card.id)
  const meta = li?.querySelector('.card-meta')
  if (meta) meta.textContent = metaText(card)
  if (state.editingId === card.id) {
    form.elements.points.value = card.points ?? ''
    pointsOn.checked = card.points != null
    syncPointsUi()
    schedulePreview()
  }
}

function managePanel(card) {
  const id = card.id
  const root = make('div', 'manage')

  /* --- État sur les téléphones --- */
  const statusRow = make('div', 'chips')
  statusRow.setAttribute('aria-live', 'polite')
  const statusBox = make('div', 'manage-status')
  const reload = make('button', 'icon-btn chip-reload', '↻')
  reload.type = 'button'
  reload.setAttribute('aria-label', 'Actualiser l’état sur les téléphones')
  reload.title = 'Actualiser'
  statusBox.append(statusRow, reload)
  const chip = (text, kind) => make('span', `chip ${kind}`, text)
  async function loadWalletStatus() {
    statusRow.replaceChildren(chip('État des téléphones…', 'muted'))
    reload.disabled = true
    try {
      const s = await api('GET', `/api/cards/${encodeURIComponent(id)}/wallet-status`)
      const chips = []
      if (!s.generated) chips.push(chip('Pas encore ajoutée sur un téléphone', 'warn'))
      else {
        chips.push(s.appleDevices > 0 ? chip(`Sur iPhone ✓${s.appleDevices > 1 ? ` (${s.appleDevices})` : ''}`, 'ok') : chip('iPhone : pas encore ajoutée', 'muted'))
        chips.push(s.googleSaved ? chip('Google Wallet ✓', 'ok') : chip('Google Wallet : pas encore', 'muted'))
      }
      chips.push(chip(`Alertes web : ${s.pushSubscribers || 0}`, s.pushSubscribers > 0 ? 'ok' : 'muted'))
      if (s.lastSeen) {
        const d = new Date(s.lastSeen)
        if (!Number.isNaN(d.getTime())) chips.push(chip(`Vue le ${d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`, 'muted'))
      }
      statusRow.replaceChildren(...chips)
    } catch (err) {
      statusRow.replaceChildren(chip('État indisponible : ' + err.message, 'warn'))
    } finally { reload.disabled = false }
  }
  reload.addEventListener('click', loadWalletStatus)

  /* --- Points --- */
  const pts = make('section', 'pts')
  const ptsTitle = make('h4', null, 'Points')
  ptsTitle.id = uid('pts-title')
  pts.setAttribute('aria-labelledby', ptsTitle.id)
  const balance = make('p', 'pts-balance')
  balance.setAttribute('aria-live', 'polite')
  balance.setAttribute('aria-atomic', 'true')
  const num = make('span', 'pts-num')
  const unit = make('span', 'pts-unit')
  balance.append(num, unit)

  const steps = make('div', 'pts-steps')
  steps.setAttribute('role', 'group')
  steps.setAttribute('aria-label', 'Nombre de points par appui')
  const custom = make('input', 'pts-custom')
  Object.assign(custom, { type: 'number', min: 1, max: 100000, step: 1, inputMode: 'numeric', placeholder: 'Nombre', hidden: true })
  custom.setAttribute('aria-label', 'Nombre de points personnalisé')
  let step = 1
  const stepBtns = []
  const mkStep = (label, value) => {
    const b = make('button', 'step', label)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(value === step))
    b.addEventListener('click', () => {
      for (const x of stepBtns) x.setAttribute('aria-pressed', String(x === b))
      custom.hidden = value !== 'custom'
      if (value === 'custom') { custom.focus(); step = Math.trunc(Number(custom.value)) || 0 } else step = value
      syncControls()
    })
    stepBtns.push(b)
    return b
  }
  steps.append(...STEPS.map(v => mkStep(String(v), v)), mkStep('Autre', 'custom'), custom)
  custom.addEventListener('input', () => { step = Math.max(0, Math.trunc(Number(custom.value)) || 0); syncControls() })

  const controls = make('div', 'pts-controls')
  const minus = make('button', 'btn big pts-minus')
  const plus = make('button', 'btn big primary pts-plus')
  minus.type = plus.type = 'button'
  controls.append(minus, plus)
  const ptsMsg = make('p', 'manage-msg')
  ptsMsg.setAttribute('role', 'status')
  pts.append(ptsTitle, balance, steps, controls, ptsMsg)

  let points = card.points ?? 0
  let chain = Promise.resolve()
  function renderBalance() {
    num.textContent = new Intl.NumberFormat('fr-FR').format(points)
    unit.textContent = Math.abs(points) > 1 ? ' points' : ' point'
  }
  function syncControls() {
    const ok = step >= 1 && step <= 100000
    minus.textContent = ok ? `− ${step}` : '−'
    plus.textContent = ok ? `+ ${step}` : '+'
    minus.setAttribute('aria-label', ok ? `Retirer ${plural(step, 'point')}` : 'Retirer des points')
    plus.setAttribute('aria-label', ok ? `Ajouter ${plural(step, 'point')}` : 'Ajouter des points')
    plus.disabled = !ok
    minus.disabled = !ok || points - step < 0
  }
  function apply(sign) {
    const delta = sign * step
    if (!delta) return

    ptsMsg.className = 'manage-msg'
    ptsMsg.textContent = 'Enregistrement…'
    chain = chain.then(async () => {
      try {
        const r = await api('POST', `/api/cards/${encodeURIComponent(id)}/points`, { delta })
        cardChanged(r.card)
        const w = r.wallet
        const phone = !w ? 'La carte n’est pas encore sur un téléphone.'
          : w.error ? `Téléphone non mis à jour : ${w.error}`
          : w.notifiedDevices > 0 ? `Le client est prévenu (${plural(w.notifiedDevices, 'téléphone')}).`
          : 'Carte mise à jour.'
        ptsMsg.className = 'manage-msg ' + (w?.error ? 'warn' : 'ok')
        ptsMsg.textContent = `${delta > 0 ? '+' : '−'}${Math.abs(delta)} → solde ${r.card.points}. ${phone}`
      } catch (err) {
        ptsMsg.className = 'manage-msg err'
        ptsMsg.textContent = err.message
      } finally { syncControls() }
    })
  }
  minus.addEventListener('click', () => apply(-1))
  plus.addEventListener('click', () => apply(1))

  /* --- Notification --- */
  const notif = make('section', 'notif')
  const nTitle = make('h4', null, 'Envoyer une notification')
  nTitle.id = uid('notif-title')
  notif.setAttribute('aria-labelledby', nTitle.id)
  const hint = make('p', 'muted small', 'Le message s’affiche sur l’écran verrouillé des clients qui ont ajouté la carte.')
  const taId = uid('notif-msg')
  const taLabel = make('label', 'visually-hidden', 'Message de la notification')
  taLabel.htmlFor = taId
  const ta = make('textarea')
  Object.assign(ta, { id: taId, rows: 3, maxLength: 200, placeholder: 'Votre message (200 caractères max)' })
  const counter = make('span', 'muted small counter', '0 / 200')
  counter.id = uid('notif-count')
  ta.setAttribute('aria-describedby', counter.id)
  const tpl = make('div', 'templates')
  tpl.setAttribute('role', 'group')
  tpl.setAttribute('aria-label', 'Messages tout prêts')
  for (const text of TEMPLATES) {
    const b = make('button', 'tpl', text)
    b.type = 'button'
    b.addEventListener('click', () => { ta.value = text; syncNotif(); ta.focus() })
    tpl.append(b)
  }
  const send = make('button', 'btn primary send', 'Envoyer la notification')
  send.type = 'button'
  const nMsg = make('p', 'manage-msg')
  nMsg.setAttribute('role', 'status')
  const sendRow = make('div', 'send-row')
  sendRow.append(counter, send)
  notif.append(nTitle, hint, tpl, taLabel, ta, sendRow, nMsg)
  function syncNotif() {
    counter.textContent = `${ta.value.length} / 200`
    send.disabled = !ta.value.trim()
  }
  ta.addEventListener('input', syncNotif)
  send.addEventListener('click', async () => {
    const message = ta.value.trim()
    if (!message) return
    send.disabled = true
    send.setAttribute('aria-busy', 'true')
    nMsg.className = 'manage-msg'
    nMsg.textContent = 'Envoi…'
    try {
      const r = await api('POST', `/api/cards/${encodeURIComponent(id)}/notify`, { message })
      const n = Number(r?.notifiedDevices) || 0
      nMsg.className = 'manage-msg ok'
      nMsg.textContent = n > 0 ? `Envoyé à ${plural(n, 'téléphone')}.` : 'Message enregistré sur la carte, mais aucun téléphone ne l’a encore ajoutée.'
      ta.value = ''
    } catch (err) {
      nMsg.className = 'manage-msg err'
      nMsg.textContent = err.message
    } finally {
      send.removeAttribute('aria-busy')
      syncNotif()
    }
  })

  root.append(statusBox, pts, notif)
  const m = {
    id, root,
    update(c) { points = c.points ?? 0; renderBalance(); syncControls() },
  }
  managers.add(m)
  renderBalance(); syncControls(); syncNotif()
  loadWalletStatus()
  return root
}

/* ---------- Démarrage ---------- */
async function loadDemo() {
  await designsReady
  try { fillForm(await api('GET', '/api/demo')) } catch (err) { fillForm({}); showAlert('Démo indisponible : ' + err.message) }
}

syncFieldsUi()
syncPointsUi()
loadStatus()
loadDemo()
loadCards()

// Copier le lien client
$('#share-copy').addEventListener('click', async () => {
  const input = $('#share-url')
  try { await navigator.clipboard.writeText(input.value) } catch { input.select(); document.execCommand('copy') }
  $('#share-copy').textContent = 'Copié ✓'
  setTimeout(() => { $('#share-copy').textContent = 'Copier' }, 1500)
})
