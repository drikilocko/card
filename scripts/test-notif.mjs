// Test des notifications : 1re notification tout de suite, 2e après N minutes (5 par défaut).
// Usage : node scripts/test-notif.mjs <id-de-carte> [minutes]   (le serveur doit tourner)
const [id, minutes = '5'] = process.argv.slice(2)
const base = process.env.SERVER_URL || `http://localhost:${process.env.PORT || 3000}`
if (!id) { console.error('Usage : node scripts/test-notif.mjs <id-de-carte> [minutes]'); process.exit(1) }

async function send(message) {
  const res = await fetch(`${base}/api/cards/${id}/notify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) })
  const data = await res.json()
  const at = new Date().toLocaleTimeString('fr-FR')
  if (!res.ok) { console.error(`[${at}] échec : ${data.error}`); process.exit(1) }
  console.log(`[${at}] envoyé « ${message} » → appareils notifiés : ${data.notifiedDevices ?? '?'}${data.unchanged ? ' (inchangé)' : ''}`)
}

await send('Bienvenue ! Votre carte est activée ✅')
console.log(`Prochaine notification dans ${minutes} min…`)
await new Promise(r => setTimeout(r, Number(minutes) * 60_000))
await send(`🎁 Surprise : +50 points offerts (${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })})`)
