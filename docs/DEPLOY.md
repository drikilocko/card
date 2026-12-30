# Mettre l'app en ligne (Vercel) sous dreamyyspace.com/cartes

Résultat : les cartes s'ouvrent sur **https://www.dreamyyspace.com/cartes** (le portfolio
renvoie `/cartes/...` vers cette app). Tout est gratuit (offre Hobby de Vercel + Upstash gratuit).

Comptez 15 minutes. Vous avez besoin : du compte GitHub qui contient le dépôt `drikilocko/card`,
et de votre clé WalletWallet (`ww_live_...`).

---

## 1. Préparer les clés des alertes web (une seule fois)

Sur votre ordinateur, dans le dossier du projet :

```
npm run vapid
```

Trois lignes s'affichent (`VAPID_PUBLIC_KEY=...`, `VAPID_PRIVATE_KEY=...`, `VAPID_SUBJECT=...`).
Gardez-les de côté pour l'étape 4. **Ne les régénérez plus ensuite** : changer ces clés
désabonne tous les téléphones déjà abonnés aux alertes.

## 2. Importer le projet dans Vercel

1. Allez sur https://vercel.com et connectez-vous **avec GitHub**.
2. Cliquez **Add New… → Project**.
3. Dans la liste, choisissez le dépôt **card** → **Import**.
4. Ne changez rien aux réglages de construction (le fichier `vercel.json` s'en occupe).
5. N'appuyez pas encore sur Deploy si vous pouvez ouvrir « Environment Variables » : faites
   d'abord l'étape 4. Sinon, déployez, puis revenez à l'étape 4 et redéployez.

## 3. Ajouter la base de données (Upstash Redis, gratuit)

Sans elle, les cartes seraient perdues à chaque redémarrage.

1. Dans votre projet Vercel : onglet **Storage** → **Create Database** (ou **Browse Marketplace**).
2. Choisissez **Upstash** → **Upstash for Redis** → offre **Free** → région la plus proche (Europe).
3. Créez-la puis cliquez **Connect Project** et choisissez ce projet.

Vercel ajoute tout seul `KV_REST_API_URL` et `KV_REST_API_TOKEN` : l'app les détecte.

## 4. Variables d'environnement

Projet Vercel → **Settings → Environment Variables**. Ajoutez (environnement **Production**) :

| Nom | Valeur |
| --- | --- |
| `WALLETWALLET_API_KEY` | votre clé WalletWallet (`ww_live_...`) |
| `ADMIN_PASSWORD` | un mot de passe solide pour l'éditeur (espace commerçant) |
| `PUBLIC_URL` | `https://www.dreamyyspace.com` |
| `BASE_PATH` | `/cartes` |
| `VAPID_PUBLIC_KEY` | la valeur de l'étape 1 |
| `VAPID_PRIVATE_KEY` | la valeur de l'étape 1 |
| `VAPID_SUBJECT` | `mailto:contact@dreamyyspace.com` |

Facultatif : `WALLETWALLET_PRO=1` (si vous avez l'offre Pro), `WELCOME_MESSAGE`.

## 5. Déployer

Onglet **Deployments** → sur le dernier déploiement, menu **⋯ → Redeploy** (obligatoire après
avoir ajouté des variables). Ensuite, chaque `git push` sur la branche principale redéploie seul.

## 6. Noter l'adresse du projet (pour le portfolio)

Onglet **Settings → Domains** (ou en haut de la page du projet) : l'adresse ressemble à
**`https://card-xxxx.vercel.app`**. C'est elle que le portfolio doit utiliser pour renvoyer
`/cartes/...` (en gardant le préfixe `/cartes`), par exemple dans le `vercel.json` du portfolio :

```json
{ "rewrites": [ { "source": "/cartes/:path*", "destination": "https://card-xxxx.vercel.app/cartes/:path*" },
                { "source": "/cartes", "destination": "https://card-xxxx.vercel.app/cartes" } ] }
```

## 7. Vérifier

1. Ouvrez `https://www.dreamyyspace.com/cartes/` → le mot de passe est demandé (identifiant :
   n'importe lequel, mot de passe : `ADMIN_PASSWORD`).
2. Créez une carte, ouvrez son lien client `.../cartes/c/<id>` sur un téléphone, ajoutez-la.
3. La notification de bienvenue arrive quelques secondes après l'ajout : la page client demande
   elle-même au serveur si la carte est installée (pas de tâche de fond sur Vercel).

## Bon à savoir

- L'adresse Vercel directe (`https://card-xxxx.vercel.app/`) marche aussi, sans `/cartes`.
  Les QR codes et liens partagés pointent toujours vers `https://www.dreamyyspace.com/cartes/...`.
- Bienvenue même si la page client est fermée (facultatif) : ajoutez `CRON_SECRET` (un texte
  secret au hasard) puis faites appeler toutes les minutes, par un service gratuit comme
  cron-job.org, l'adresse `https://www.dreamyyspace.com/cartes/api/cron/welcome` avec l'en-tête
  `Authorization: Bearer <CRON_SECRET>`.
- En local rien ne change : `npm start`, données dans `data/*.json`, sans préfixe.
