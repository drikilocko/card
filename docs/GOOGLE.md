# Google Wallet — passer du mode démo au mode réel

Objectif : obtenir un **Issuer ID** et une **clé JSON de compte de service** pour que le serveur
signe un lien « Enregistrer dans Google Wallet » (un JWT, carte de type *Generic*).

Contrairement à Apple, c'est gratuit et aucun certificat n'est à convertir.
Il faut un compte Google (de préférence celui de l'entreprise, pas un compte perso).

## 1. Créer le compte émetteur (Issuer ID)

1. Ouvrir https://pay.google.com/business/console
2. Créer un profil d'entreprise si demandé (nom, pays : Togo, adresse).
3. Menu **Google Wallet API** → accepter les conditions.
4. Noter l'**Issuer ID** (un long nombre, en haut de la page ou dans l'URL) : c'est `GOOGLE_ISSUER_ID`.

## 2. Projet Google Cloud et API

1. Ouvrir https://console.cloud.google.com et créer un projet (ex. `wallet-cards`).
2. **API et services → Bibliothèque**, chercher **Google Wallet API**, cliquer **Activer**.
   (Lien direct : https://console.cloud.google.com/apis/library/walletobjects.googleapis.com)

## 3. Compte de service

1. **IAM et administration → Comptes de service → Créer un compte de service**.
2. Nom : `wallet-signer`. Aucun rôle Cloud n'est nécessaire, cliquer **OK**.
3. Noter son adresse : `wallet-signer@votre-projet.iam.gserviceaccount.com`.

## 4. Clé JSON

1. Ouvrir le compte de service → onglet **Clés** → **Ajouter une clé → Créer une clé → JSON**.
2. Un fichier `.json` est téléchargé : le renommer et le placer dans `certs/google-sa.json`.
3. Il contient `private_key` et `client_email`. **Ne jamais le committer** (voir `certs/README.md`).

Si la création de clé est bloquée (« Service account key creation is disabled »), une règle
d'organisation l'interdit : un administrateur doit lever `iam.disableServiceAccountKeyCreation`.

## 5. Autoriser le compte de service dans la console Wallet

Sans cette étape, Google refuse les cartes signées par la clé.

1. Retour sur https://pay.google.com/business/console
2. Menu **Utilisateurs** (Users) → **Inviter un utilisateur**.
3. Coller l'adresse e-mail du compte de service, niveau d'accès **Développeur**, puis **Inviter**.

## 6. Remplir `.env`

```ini
GOOGLE_ISSUER_ID=3388000000012345678
GOOGLE_SA_JSON=certs/google-sa.json
PUBLIC_URL=https://votre-tunnel.ngrok-free.app
```

Redémarrer `npm start`. La console doit afficher « Google Wallet : actif ».

## 7. PUBLIC_URL en https (logo)

La carte Google ne contient pas l'image : elle contient une **URL** du logo, que les serveurs
de Google téléchargent. Cette URL doit être publique et en **https**. `http://localhost` ne
marchera donc pas : le lien s'ouvre, mais la carte est refusée ou s'affiche sans logo.

En local, utilisez un tunnel :

```bash
npx ngrok http 3000        # ou : cloudflared tunnel --url http://localhost:3000
```

Copiez l'adresse `https://...` affichée dans `PUBLIC_URL`, puis redémarrez le serveur.
Ouvrez ensuite le site **via cette adresse**, pas via localhost.

## 8. Mode démo de Google (avant validation)

Un nouveau compte émetteur est en **Demo mode** :

- Seuls les comptes Google **ajoutés dans la console** (menu Utilisateurs, ou comptes de test
  s'ils sont proposés) peuvent enregistrer la carte. Les autres voient une erreur.
- La carte affiche une mention « [TEST ONLY] » / « Démo ».

Pour ouvrir à tout le monde : console → **Google Wallet API → Demander l'accès à la publication**
(Request publishing access). Google vérifie le profil d'entreprise et le design de la classe de
carte ; comptez quelques jours. Aucun changement de code n'est nécessaire ensuite.

## 9. Tester sur Android

1. Sur un téléphone Android connecté à un compte Google autorisé (étape 8), avec Google Wallet installé.
2. Ouvrir le site via l'URL `https://` du tunnel, créer la carte, toucher « Ajouter à Google Wallet ».
3. Une page Google s'ouvre avec l'aperçu de la carte → **Enregistrer**.

Le lien fonctionne aussi depuis un ordinateur : la carte est enregistrée sur le compte Google
et apparaît sur le téléphone connecté au même compte.

## Erreurs fréquentes

| Symptôme | Cause probable |
|---|---|
| « Something went wrong / Un problème est survenu » | Compte de service non invité dans la console (étape 5), ou Issuer ID erroné |
| « This pass isn't available / not authorized » | Mode démo : le compte Google qui enregistre n'est pas autorisé (étape 8) |
| Carte sans logo, ou refusée à cause de l'image | `PUBLIC_URL` en http, localhost, ou tunnel arrêté |
| Erreur de signature JWT | Mauvais fichier JSON, ou clé supprimée dans Google Cloud |
| API désactivée | Étape 2 non faite dans le **même** projet que le compte de service |

Documentation officielle : https://developers.google.com/wallet/generic
