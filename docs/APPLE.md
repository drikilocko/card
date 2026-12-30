# Apple Wallet — passer du mode démo au mode réel

Objectif : obtenir trois fichiers (`pass-cert.pem`, `pass-key.pem`, `wwdr.pem`) et deux
identifiants (Pass Type ID, Team ID) pour que le serveur signe de vrais fichiers `.pkpass`.

Il faut OpenSSL (fourni avec Git for Windows : ouvrir « Git Bash » ; déjà présent sur macOS/Linux).
Toutes les commandes se lancent à la racine du projet.

## 1. Compte Apple Developer

Inscription au **Apple Developer Program** : 99 USD par an, sur developer.apple.com/programs.
Un compte gratuit ne permet pas de créer de Pass Type ID. Comptez de quelques heures à quelques
jours pour la validation (plus long pour un compte « organisation », qui demande un numéro D-U-N-S).

Notez votre **Team ID** (10 caractères) : developer.apple.com/account → « Membership details ».

## 2. Créer le Pass Type ID

1. Ouvrir https://developer.apple.com/account/resources/identifiers/list/passTypeId
2. Cliquer sur **+**, choisir **Pass Type IDs**, Continuer.
3. Description : `Cartes fidélité`. Identifier : `pass.com.votre-studio.fidelite`
   (format inversé, doit commencer par `pass.`).
4. Register. Cet identifiant sera `APPLE_PASS_TYPE_ID`.

## 3. Créer la clé privée et la demande de certificat (CSR)

```bash
openssl genrsa -out certs/pass-key.pem 2048
openssl req -new -key certs/pass-key.pem -out certs/pass.csr \
  -subj "/emailAddress=vous@exemple.com/CN=Cartes fidelite/C=TG"
```

`pass-key.pem` est la clé privée : ne la perdez pas, elle ne peut pas être récupérée.
Elle n'a pas de mot de passe, donc `APPLE_KEY_PASSPHRASE` reste vide.

## 4. Obtenir le certificat

1. Dans la liste des Pass Type IDs, cliquer sur le vôtre → **Create Certificate**.
2. Envoyer `certs/pass.csr`, valider, puis **Download** : vous obtenez `pass.cer`.
3. Le placer dans `certs/`. Il est valable environ un an : pensez à le renouveler.

## 5. Convertir le certificat en PEM

Le `.cer` d'Apple est au format binaire DER :

```bash
openssl x509 -inform DER -in certs/pass.cer -out certs/pass-cert.pem
```

**Variante Mac (Trousseau)** : si vous avez créé le CSR avec « Trousseau d'accès », double-cliquez
le `.cer`, exportez certificat + clé en `pass.p12`, puis :

```bash
openssl pkcs12 -in certs/pass.p12 -clcerts -nokeys -out certs/pass-cert.pem -legacy
openssl pkcs12 -in certs/pass.p12 -nocerts -out certs/pass-key.pem -legacy
```

La seconde commande demande un mot de passe pour la clé : mettez-le dans `APPLE_KEY_PASSPHRASE`.
(Retirez `-legacy` si votre OpenSSL est antérieur à la version 3.)

## 6. Certificat intermédiaire Apple WWDR G4

Télécharger **Worldwide Developer Relations - G4** sur https://www.apple.com/certificateauthority/
(lien direct : https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer), puis :

```bash
openssl x509 -inform DER -in certs/AppleWWDRCAG4.cer -out certs/wwdr.pem
```

Vérification rapide (l'émetteur de votre certificat doit être « ... G4 ») :

```bash
openssl x509 -in certs/pass-cert.pem -noout -subject -issuer -enddate
```

## 7. Remplir `.env`

```ini
APPLE_PASS_TYPE_ID=pass.com.votre-studio.fidelite
APPLE_TEAM_ID=ABCDE12345
APPLE_CERT_PEM=certs/pass-cert.pem
APPLE_KEY_PEM=certs/pass-key.pem
APPLE_KEY_PASSPHRASE=
APPLE_WWDR_PEM=certs/wwdr.pem
```

Redémarrer `npm start`. La console doit afficher « Apple Wallet : signé ».
Vous pouvez supprimer `pass.csr` et `pass.cer`, gardez les `.pem` en lieu sûr.

## 8. Tester sur un iPhone

Le `.pkpass` doit être ouvert **dans Safari** sur l'iPhone (Chrome iOS fonctionne aussi
dans les versions récentes, Safari reste la référence) :

- **Même Wi-Fi** : sur l'iPhone, ouvrez `http://IP-DU-PC:3000` (ex. `http://192.168.1.20:3000`),
  créez la carte, touchez « Ajouter à Apple Wallet ». Autorisez Node dans le pare-feu Windows si besoin.
- **Tunnel https** (ngrok, Cloudflare Tunnel) : plus simple à partager, ouvrez l'URL publique.
- **AirDrop ou mail** : téléchargez le `.pkpass` sur le PC/Mac et envoyez-le ; l'iPhone propose
  « Ajouter ». Sur Mac, double-cliquer le fichier l'ouvre aussi dans l'aperçu Wallet.

## Erreurs fréquentes

| Symptôme | Cause probable |
|---|---|
| « Safari ne peut pas télécharger ce fichier » | Signature invalide ; `APPLE_PASS_TYPE_ID` ou `APPLE_TEAM_ID` différents de ceux du certificat ; mauvais WWDR (prendre G4) ; certificat de test auto-signé |
| Le pass s'ouvre sur Mac mais pas sur iPhone | Image obligatoire manquante (`icon.png`) ou JSON invalide |
| Rien ne se passe, du texte bizarre s'affiche | Mauvais type MIME, ou lien ouvert dans une app qui ne gère pas Wallet |
| `bad decrypt` / erreur de clé | Mauvais `APPLE_KEY_PASSPHRASE`, ou la clé ne correspond pas au certificat |
| Marchait, ne marche plus | Certificat expiré (1 an) : en recréer un avec la même clé ou une nouvelle |

Vérifier que la clé et le certificat vont ensemble (les deux lignes doivent être identiques) :

```bash
openssl x509 -noout -modulus -in certs/pass-cert.pem | openssl md5
openssl rsa  -noout -modulus -in certs/pass-key.pem  | openssl md5
```

Sur Mac, l'app « Console » (filtre `passd`) donne la raison exacte d'un refus.
Documentation officielle : https://developer.apple.com/documentation/walletpasses
