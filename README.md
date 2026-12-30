# Wallet Cards — cartes fidélité pour Apple Wallet et Google Wallet

MVP qui répond à une question : **une entreprise peut-elle créer sa carte (fidélité, membre,
événement, coupon) sur une page web, et ses clients l'ajouter à leur téléphone ?** Oui.

- **iPhone** : le serveur génère un fichier `.pkpass` signé avec un certificat Apple « Pass Type ID ».
  Safari l'ouvre et propose « Ajouter à Apple Wallet ».
- **Android** : le serveur génère un lien « Enregistrer dans Google Wallet » (un JWT signé par un
  compte de service Google Cloud, carte de type *Generic*).

## Démarrage rapide

Prérequis : Node.js 20 ou plus.

```bash
npm install
npm start          # ou : npm run dev (redémarre à chaque modification)
```

Ouvrir http://localhost:3000, remplir le formulaire (nom, couleurs, logo, points, code-barres),
regarder l'aperçu, puis cliquer sur les boutons Apple / Google.

Tests : `npm test`.

## Mode démo et mode réel

Aucune clé n'est nécessaire pour lancer l'app. Au démarrage, la console indique l'état :

```
Wallet Cards : http://localhost:3000 (port 3000)
  Apple Wallet : démo (pass non signé)
  Google Wallet : démo (aperçu sans lien)
```

| | Mode démo (sans clés) | Mode réel (clés dans `.env`) |
|---|---|---|
| Apple | `.pkpass` construit mais **non signé** : utile pour inspecter son contenu, l'iPhone le refuse | `.pkpass` signé, s'ajoute dans Wallet |
| Google | Aperçu des données de la carte, pas de lien valide | Vrai lien Google Wallet |

Pour passer en mode réel :

1. `cp .env.example .env` (Windows : `copy .env.example .env`)
2. Apple : suivre [docs/APPLE.md](docs/APPLE.md) (compte développeur payant, 99 USD/an).
3. Google : suivre [docs/GOOGLE.md](docs/GOOGLE.md) (gratuit).
4. Placer les fichiers dans `certs/` (voir [certs/README.md](certs/README.md)) et redémarrer.

Les deux plateformes sont indépendantes : on peut activer l'une sans l'autre.
`GET /api/status` renvoie `{ apple, google, publicUrl }` pour vérifier.

## Structure du projet

```
server.js               Serveur Express : API des cartes, .pkpass, lien Google
src/config.js           Lecture de .env et des fichiers de certs/
src/model.js            Modèle commun d'une carte + validation
src/store.js            Stockage des cartes (data/cards.json)
src/assets.js           Images (logo, icônes) générées avec sharp
src/apple/pass.js       Construction du pass.json et du zip .pkpass
src/apple/sign.js       Signature PKCS#7 du manifest.json (node-forge)
src/google/wallet.js    Classe et objet Generic, JWT RS256 « Ajouter à Google Wallet »
public/                 Page web : formulaire, aperçu de la carte
scripts/make-test-certs.mjs   Faux certificats pour tester la signature
tests/                  Tests (node --test)
docs/                   Guides Apple et Google
certs/                  Vos clés et certificats (jamais committés)
data/                   Cartes enregistrées (jamais committées)
```

API principale :

| Méthode | Route | Rôle |
|---|---|---|
| GET / POST | `/api/cards` | Lister / créer une carte |
| GET / PUT / DELETE | `/api/cards/:id` | Lire / modifier / supprimer |
| GET | `/api/cards/:id/apple.pkpass` | Télécharger le pass Apple |
| GET | `/api/cards/:id/google` | Obtenir le lien Google Wallet |
| GET | `/api/cards/:id/google-logo.png` | Logo servi aux serveurs Google |

## Tester sur un téléphone

- **Même Wi-Fi** : ouvrir `http://IP-DU-PC:3000` sur le téléphone (autoriser Node dans le pare-feu).
- **Google** exige une adresse **https** publique pour le logo : lancer un tunnel
  (`npx ngrok http 3000`), mettre l'URL dans `PUBLIC_URL`, redémarrer, ouvrir le site via cette URL.

## Limites de l'MVP

- **Pas de mise à jour des cartes déjà installées** : si on change les points, le client doit
  ré-ajouter la carte. Pas de notification push.
- **Stockage simple** : un fichier JSON local, pas de base de données. Ne tient pas la charge
  et se perd sur un hébergeur sans disque persistant.
- **Aucune authentification** : n'importe qui ayant l'URL peut créer, modifier ou supprimer des cartes.
- **Une carte = un client** : pas encore de « modèle » d'entreprise distribué à des milliers de clients.
- Google en mode démo : seuls les comptes de test peuvent enregistrer la carte (voir docs/GOOGLE.md).

## Prochaines étapes

1. **Mises à jour Apple** : implémenter le *web service* Apple Wallet (`webServiceURL` +
   `authenticationToken`, routes d'enregistrement des appareils) et envoyer un push APNs
   pour que l'iPhone récupère la nouvelle version du pass.
2. **Mises à jour Google** : `PATCH` de l'objet via l'API Google Wallet
   (`walletobjects.googleapis.com/walletobjects/v1/genericObject/{id}`) pour changer les points ;
   la carte se met à jour seule sur le téléphone.
3. **Authentification** : comptes entreprise, chaque entreprise ne voit que ses cartes.
4. **Base de données** (PostgreSQL ou SQLite) à la place du fichier JSON.
5. **Hébergement en HTTPS** (Render, Railway, VPS + Caddy…) avec les secrets en variables
   d'environnement, et une vraie `PUBLIC_URL`.
6. Page « inscription client » : un QR code en magasin → le client remplit son nom → reçoit sa carte.
7. Demander l'accès à la publication Google et faire valider le design de la carte.

## Option sans compte Apple : WalletWallet

Sans certificat Apple ni compte Google, l'app peut faire signer les cartes par
[WalletWallet](https://api.walletwallet.dev) (offre gratuite : 1 000 cartes/mois,
couleurs prédéfinies). Mettre `WALLETWALLET_API_KEY=...` dans `.env` : les boutons
« Ajouter à Apple Wallet » et « Ajouter à Google Wallet » donnent alors de vraies cartes.
Dès que tes propres certificats Apple / compte Google sont configurés, ils sont utilisés en priorité.
