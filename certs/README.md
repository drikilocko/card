# Dossier `certs/` — clés et certificats

Ce dossier contient les **secrets** qui permettent de signer les cartes.
Tout son contenu est ignoré par git (voir `.gitignore`), sauf ce README.

**Ne jamais committer, envoyer par mail ou publier ces fichiers.**
Quiconque possède la clé Apple ou la clé Google peut émettre des cartes à votre nom.

## Fichiers attendus

| Fichier | Rôle | Comment l'obtenir |
|---|---|---|
| `pass-cert.pem` | Certificat Apple « Pass Type ID » | [docs/APPLE.md](../docs/APPLE.md), étapes 3 à 5 |
| `pass-key.pem` | Clé privée liée à ce certificat | [docs/APPLE.md](../docs/APPLE.md), étape 3 |
| `wwdr.pem` | Certificat intermédiaire Apple WWDR G4 | [docs/APPLE.md](../docs/APPLE.md), étape 6 |
| `google-sa.json` | Clé JSON du compte de service Google Cloud | [docs/GOOGLE.md](../docs/GOOGLE.md), étape 4 |

Les noms ci-dessus sont les valeurs par défaut. Vous pouvez en choisir d'autres :
indiquez alors les chemins dans `.env` (`APPLE_CERT_PEM`, `APPLE_KEY_PEM`,
`APPLE_WWDR_PEM`, `GOOGLE_SA_JSON`).

## Certificats de test

`npm run certs:test` génère ici `test-pass-cert.pem`, `test-pass-key.pem` et `test-wwdr.pem`
(fausse autorité). Pour les utiliser, pointez `APPLE_CERT_PEM`, `APPLE_KEY_PEM` et
`APPLE_WWDR_PEM` dessus. Ils servent seulement à tester la chaîne de signature en local :
un iPhone **refusera** un pass signé avec eux.

## En production

Sur un hébergeur, préférez un gestionnaire de secrets (variables d'environnement
chiffrées, volume privé) plutôt que de copier ces fichiers dans l'image ou le dépôt.
Si une clé a fuité : révoquez le certificat sur developer.apple.com, ou supprimez
la clé du compte de service dans Google Cloud, puis recréez-en une.
