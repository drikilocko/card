// Génère une paire de clés VAPID (alertes web) à coller dans Vercel → Settings → Environment Variables.
// Usage : npm run vapid. Générez-les UNE fois : les changer désabonne tous les téléphones.
import * as webpush from 'web-push'

const k = webpush.generateVAPIDKeys()
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`)
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`)
console.log('VAPID_SUBJECT=mailto:contact@dreamyyspace.com')
