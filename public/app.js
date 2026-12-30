// Interface : formulaire, aperçu en direct, création et liste des cartes.
const $ = (sel, root = document) => root.querySelector(sel)
const form = $('#card-form')
const MAX_FIELDS = 4
const MAX_LOGO = 500 * 1024

const state = {
  editingId: null,
  logoPng: null,
  status: { apple: false, google: false },
  googleResult: null,
  currentId: null,
}

let preview = null
const previewReady = import('/preview.js')
  .then(m => { preview = m })
  .catch(err => { console.warn('Aperçu indisponible :', err) })

/* ---------- API ---------- */
async function api(method, url, body) {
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
    points: v('points') === '' ? null : Number(v('points')),
    expires: v('expires') || null,
    colors: { background: f.bg.value, foreground: f.fg.value, label: f.lb.value },
    barcode: { format: f.barcodeFormat.value, message: v('barcodeMessage') },
    fields,
    locations: v('locations'),
    nearbyText: v('nearbyText'),
    portal: { url: v('portalUrl') || 'https://www.dreamyyspace.com', label: v('portalLabel') || 'Notre site' },
    logoPng: state.logoPng,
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
  btnApple.href = `/api/cards/${encodeURIComponent(card.id)}/apple.pkpass`
  const shareUrl = `${location.origin}/c/${encodeURIComponent(card.id)}`
  $('#share-url').value = shareUrl
  $('#share-qr').src = `/c/${encodeURIComponent(card.id)}/qr.svg`
  updateAppleLabel()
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
const list = $('#cards'), empty = $('#cards-empty')
async function loadCards() {
  let cards
  try { cards = await api('GET', '/api/cards') } catch (err) { showAlert('Liste des cartes : ' + err.message); return }
  cards = Array.isArray(cards) ? cards : []
  empty.hidden = cards.length > 0
  list.replaceChildren(...cards.map(cardItem))
}

function cardItem(card) {
  const li = document.createElement('li')
  const sw = document.createElement('span')
  sw.className = 'swatch'
  sw.style.background = card.colors?.background || '#111'
  sw.style.borderLeft = `6px solid ${card.colors?.label || '#999'}`
  const info = document.createElement('div')
  info.className = 'card-info'
  const t = document.createElement('strong')
  t.textContent = `${card.organization} · ${card.title}`
  const s = document.createElement('span')
  s.textContent = [card.holderName, card.memberId].filter(Boolean).join(' · ')
  info.append(t, s)

  const actions = document.createElement('div')
  actions.className = 'card-actions'
  const open = btn('Ouvrir', `Afficher les boutons Wallet pour ${card.organization}`)
  open.addEventListener('click', () => showResult(card))
  const edit = btn('Modifier', `Modifier la carte ${card.organization}`)
  edit.addEventListener('click', () => {
    hideAlert()
    fillForm(card)
    setEditing(card)
    showResult(card)
    form.elements.organization.focus()
    form.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
  const del = btn('Supprimer', `Supprimer la carte ${card.organization}`)
  del.classList.add('danger')
  del.addEventListener('click', async () => {
    if (!confirm(`Supprimer la carte « ${card.organization} · ${card.title} » ?`)) return
    try {
      await api('DELETE', `/api/cards/${encodeURIComponent(card.id)}`)
      if (state.editingId === card.id) setEditing(null)
      if (state.currentId === card.id) { result.hidden = true; state.currentId = null }
      showAlert('Carte supprimée.', 'info')
      loadCards()
    } catch (err) { showAlert(err.message) }
  })
  actions.append(open, edit, del)
  li.append(sw, info, actions)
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

/* ---------- Démarrage ---------- */
async function loadDemo() {
  try { fillForm(await api('GET', '/api/demo')) } catch (err) { fillForm({}); showAlert('Démo indisponible : ' + err.message) }
}

syncFieldsUi()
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
