// Espace client : affiche la carte et active les alertes Web Push (elles sonnent, gratuitement).
const $ = id => document.getElementById(id)
// Base de l'appli (/cartes en production) : toutes les adresses sont construites à partir d'elle
const BASE = (document.querySelector('meta[name="app-base"]')?.content
  || location.pathname.replace(/\/espace\/[^/]*\/?$/, '')).replace(/\/+$/, '')
const id = (() => { const p = location.pathname.split('/'), i = p.lastIndexOf('espace'); return i >= 0 ? p[i + 1] || '' : '' })()
const STATES = ['st-ready', 'st-on', 'st-ios', 'st-ios-safari', 'st-ios-old', 'st-denied', 'st-unsupported']
const show = name => STATES.forEach(s => $(s).classList.toggle('hidden', s !== name))

// ---------- Détection de l'appareil ----------
const ua = navigator.userAgent
const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
// Version d'iOS (null si inconnue, ex. iPad en mode « ordinateur »)
const iosVersion = (() => { const m = ua.match(/OS (\d+)[_.](\d+)/); return m ? Number(m[1]) + Number(m[2]) / 100 : null })()
// Navigateurs intégrés (WhatsApp, Facebook, Instagram…) et autres navigateurs iOS : pas d'écran d'accueil
const iosNotSafari = isIOS && (/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) || /FBAN|FBAV|Instagram|WhatsApp|Line\//.test(ua))
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

// base64url → Uint8Array (clé VAPID)
function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

const api = (path, body) => fetch(BASE + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Erreur serveur.'); return r.json() })

// ---------- Affichage de la carte ----------
function renderCard(card) {
  const root = document.documentElement.style
  root.setProperty('--cbg', card.colors.background)
  root.setProperty('--cfg', card.colors.foreground)
  root.setProperty('--clabel', card.colors.label)
  document.title = `${card.organization} · Mon espace`
  $('org').textContent = card.organization
  $('ctitle').textContent = card.title
  $('sub').textContent = card.organization
  $('holder').textContent = card.holderName || '—'
  $('member').textContent = card.memberId
  if (card.points != null) { $('points').textContent = card.points; $('ptsBox').classList.remove('hidden') }
  if (card.logoPng) { $('logo').src = card.logoPng; $('logo').classList.remove('hidden') }
  renderDesign(card)
  $('portal').href = card.portal.url
  $('portalTxt').textContent = card.portal.label || 'Notre site'
  $('wallet').href = `${BASE}/c/${encodeURIComponent(card.id)}`
  $('footOrg').textContent = card.organization
  $('iosName').textContent = `« ${card.organization} »`
}

// Visuel de la carte (bandeau ou fond) ; image absente → couleur unie
function renderDesign(card) {
  const d = card.design
  if (!d || typeof d.id !== 'string' || !d.id || d.id === 'none') return
  const placement = d.placement === 'poster' ? 'poster' : 'strip'
  const img = new Image()
  img.onload = () => {
    $(placement === 'poster' ? 'cbg' : 'cstrip').style.backgroundImage = `url("${img.src.replace(/["\\\n]/g, '\\$&')}")`
    $('card').classList.add(placement)
  }
  img.src = `${BASE}/api/cards/${encodeURIComponent(card.id)}/design/preview.png?d=${encodeURIComponent(d.id)}-${placement}`
}

// ---------- Alertes ----------
let reg = null, publicKey = null

async function prepare() {
  reg = await navigator.serviceWorker.register(BASE + '/sw.js', { scope: BASE + '/' })
  await navigator.serviceWorker.ready
  publicKey = (await fetch(BASE + '/api/push/key').then(r => r.json())).publicKey
}

async function refreshState() {
  if (Notification.permission === 'denied') return show('st-denied')
  const sub = await reg.pushManager.getSubscription()
  if (sub && Notification.permission === 'granted') {
    show('st-on')
    api(`/api/cards/${id}/push/subscribe`, sub.toJSON()).catch(() => {}) // resynchronise le serveur
  } else show('st-ready')
}

async function enable() {
  const btn = $('enable'), msg = $('enableMsg')
  msg.classList.add('hidden')
  btn.disabled = true
  $('enableTxt').textContent = 'Activation…'
  try {
    // Demande d'autorisation tout de suite (iOS exige qu'elle suive directement le toucher)
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    if (perm === 'denied') return show('st-denied')
    if (perm !== 'granted') throw new Error('Autorisation non accordée. Touchez « Autoriser » quand le téléphone le demande.')
    if (!reg || !publicKey) await prepare()
    let sub = await reg.pushManager.getSubscription()
    // Abonnement fait avec une autre clé : on le refait
    if (sub && sub.options?.applicationServerKey) {
      const cur = new Uint8Array(sub.options.applicationServerKey), want = keyBytes(publicKey)
      if (cur.length !== want.length || cur.some((b, i) => b !== want[i])) { await sub.unsubscribe(); sub = null }
    }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
    await api(`/api/cards/${id}/push/subscribe`, sub.toJSON())
    show('st-on')
  } catch (e) {
    msg.textContent = e.message || 'Impossible d\'activer les alertes.'
    msg.classList.remove('hidden')
  } finally {
    btn.disabled = false
    $('enableTxt').textContent = 'Activer les alertes'
  }
}

async function disable() {
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await api(`/api/cards/${id}/push/unsubscribe`, { endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe().catch(() => {})
  }
  show('st-ready')
}

// ---------- Démarrage ----------
async function main() {
  const r = await fetch(`${BASE}/api/cards/${encodeURIComponent(id)}`).catch(() => null)
  $('loading').classList.add('hidden')
  if (!r || !r.ok) return $('notfound').classList.remove('hidden')
  renderCard(await r.json())
  $('app').classList.remove('hidden')

  $('enable').addEventListener('click', enable)
  $('disable').addEventListener('click', disable)
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Lien copié ✓' }
    catch { prompt('Copiez ce lien :', location.href) }
  })

  if (isIOS && !standalone) {
    if (iosVersion && iosVersion < 16.04) return show('st-ios-old')
    return show(iosNotSafari ? 'st-ios-safari' : 'st-ios')
  }
  if (!pushSupported) return show(isIOS && iosVersion && iosVersion < 16.04 ? 'st-ios-old' : 'st-unsupported')
  try { await prepare(); await refreshState() } catch { show('st-ready') }
}

main()
