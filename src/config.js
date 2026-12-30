// Configuration lue dans .env. Aucune clé n'est obligatoire : sans clés, l'app tourne en mode démo.
import 'dotenv/config'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const file = p => (p ? resolve(root, p) : null)
const read = p => (p && existsSync(p) ? readFileSync(p) : null)

export const config = {
  port: Number(process.env.PORT || 3000),
  publicUrl: process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`,
  apple: {
    passTypeIdentifier: process.env.APPLE_PASS_TYPE_ID || 'pass.com.example.wallet',
    teamIdentifier: process.env.APPLE_TEAM_ID || 'ABCDE12345',
    // Certificat « Pass Type ID » exporté en .pem (cert + clé) et certificat Apple WWDR G4 en .pem
    certPem: read(file(process.env.APPLE_CERT_PEM || 'certs/pass-cert.pem')),
    keyPem: read(file(process.env.APPLE_KEY_PEM || 'certs/pass-key.pem')),
    keyPassphrase: process.env.APPLE_KEY_PASSPHRASE || '',
    wwdrPem: read(file(process.env.APPLE_WWDR_PEM || 'certs/wwdr.pem')),
  },
  google: {
    issuerId: process.env.GOOGLE_ISSUER_ID || '',
    // Fichier JSON de la clé du compte de service Google Cloud (Wallet API activée)
    serviceAccount: (() => { const b = read(file(process.env.GOOGLE_SA_JSON || 'certs/google-sa.json')); try { return b ? JSON.parse(b) : null } catch { return null } })(),
  },
}

export const status = () => ({
  apple: Boolean(config.apple.certPem && config.apple.keyPem && config.apple.wwdrPem),
  google: Boolean(config.google.issuerId && config.google.serviceAccount?.private_key),
})
