// Serveur local permanent : écoute sur PORT et lance la bienvenue automatique (toutes les 20 s).
// Toutes les routes sont dans src/app.js (partagé avec la fonction Vercel api/index.js) :
// les routeurs (push, comptoir, designs…) s'y montent, pas ici.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { config, status } from './src/config.js'
import { app } from './src/app.js'
import { getCard } from './src/store.js'
import { adminEnabled } from './src/auth.js'
import { backend } from './src/kv.js'
import { walletwalletEnabled, startWelcomeWatcher } from './src/walletwallet.js'

export { app }

// Démarrage uniquement si lancé directement (pas lors d'un import par les tests)
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  app.listen(config.port, () => {
    const s = status()
    console.log(`Wallet Cards : ${config.publicBase}/ (port ${config.port}${config.basePath ? `, préfixe ${config.basePath}` : ''})`)
    const ww = walletwalletEnabled()
    console.log(`  Apple Wallet : ${s.apple ? 'signé (certificat propre)' : ww ? 'signé par WalletWallet' : 'démo (pass non signé)'}`)
    console.log(`  Google Wallet : ${s.google ? 'actif (compte propre)' : ww ? 'actif via WalletWallet' : 'démo (aperçu sans lien)'}`)
    console.log(`  Éditeur : ${adminEnabled() ? 'protégé par mot de passe' : 'NON protégé (ADMIN_PASSWORD absent)'}`)
    console.log(`  Stockage : ${backend().backend === 'redis' ? 'Redis (Upstash)' : 'fichiers data/'}`)
    if (ww && !config.serverless) {
      startWelcomeWatcher(getCard)
      console.log('  Bienvenue automatique : actif (vérification toutes les 20 s)')
    }
  })
}
