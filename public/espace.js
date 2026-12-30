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
// Chrome sur iPhone sait ajouter à l'écran d'accueil (iOS 16.4+) : il a son propre guide
const iosChrome = isIOS && /CriOS/.test(ua)
const iosNotSafari = isIOS && (/FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) || /FBAN|FBAV|Instagram|WhatsApp|Line\//.test(ua))
// Safari 26 fige la version d'iOS dans l'agent (« OS 18_6 ») : on lit plutôt Version/26
const safariMajor = (() => { const m = ua.match(/Version\/(\d+)/); return m ? Number(m[1]) : null })()
const isIPad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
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
    if (iosNotSafari) return show('st-ios-safari')
    show('st-ios')
    wireGuide()
    // Ouvre le guide tout seul : vite à la première visite, un peu plus tard ensuite (rappel discret)
    let seen = null; try { seen = localStorage.getItem('ig-seen') } catch {}
    setTimeout(openGuide, seen ? 2500 : 700)
    return
  }
  if (!pushSupported) return show(isIOS && iosVersion && iosVersion < 16.04 ? 'st-ios-old' : 'st-unsupported')
  try { await prepare(); await refreshState() } catch { show('st-ready') }
}

// ---------- Guide animé « Sur l'écran d'accueil » ----------
// Où se trouve le bouton à toucher, selon l'appareil
function guideLayout() {
  if (iosChrome) return { arrow: 'up right', sheet: 'at-bottom', cap: 'Touchez <b>Partager</b> en haut', bar: 'top', icon: 3 }
  if (isIPad) return { arrow: 'up right', sheet: 'at-bottom', cap: 'Touchez <b>Partager</b> en haut', bar: 'top', icon: 3 }
  if (safariMajor && safariMajor >= 26) return { arrow: 'down right', sheet: 'at-bottom', cap: 'Touchez <b>⋯</b> puis <b>Partager</b>', bar: 'bottom', icon: 3, dots: true }
  return { arrow: 'down center', sheet: 'at-bottom', cap: 'Touchez <b>Partager</b> en bas', bar: 'bottom', icon: 2 }
}
const SHARE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>'
let guideTimer = null
function openGuide() {
  const L = guideLayout()
  const icons = ['‹', '›', SHARE_SVG, '▢', '▦']
  if (L.dots) { icons[2] = '▢'; icons[3] = '<b style="font-size:15px">⋯</b>' }
  const hl = L.icon
  $('igMock1').innerHTML = `<div class="bar ${L.bar === 'top' ? 'top' : ''}">${icons.slice(0, 4).map((c, i) => `<i class="${i === hl ? 'hl' : ''}">${c}</i>`).join('')}</div>`
  $('igCap1').innerHTML = L.cap
  const ig = $('ig'), arrow = $('igArrow'), back = $('igBack')
  ig.className = `ig ${L.sheet}`
  arrow.className = `ig-arrow ${L.arrow}`
  ;[ig, arrow, back].forEach(el => el.classList.remove('hidden'))
  requestAnimationFrame(() => requestAnimationFrame(() => [ig, arrow, back].forEach(el => el.classList.add('open'))))
  // Les deux gestes s'allument à tour de rôle
  let step = 1
  clearInterval(guideTimer)
  guideTimer = setInterval(() => { step = step === 1 ? 2 : 1; $('igS1').classList.toggle('on', step === 1); $('igS2').classList.toggle('on', step === 2) }, 2400)
}
function closeGuide() {
  clearInterval(guideTimer)
  const els = [$('ig'), $('igArrow'), $('igBack')]
  els.forEach(el => el.classList.remove('open'))
  setTimeout(() => els.forEach(el => el.classList.add('hidden')), 320)
  try { localStorage.setItem('ig-seen', String(Date.now())) } catch {}
}
function wireGuide() {
  $('igClose').addEventListener('click', closeGuide)
  $('igOk').addEventListener('click', closeGuide)
  $('igBack').addEventListener('click', closeGuide)
  $('igOpen')?.addEventListener('click', openGuide)
}

main()
