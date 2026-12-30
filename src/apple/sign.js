// Signature PKCS#7 détachée du manifest.json d'un .pkpass (fichier « signature »).
import forge from 'node-forge'

const toStr = b => (Buffer.isBuffer(b) ? b.toString('utf8') : String(b))
// Extrait le premier bloc PEM d'un type donné (un fichier peut contenir cert + clé)
const pemBlock = (text, re) => text.match(re)?.[0] || null

const CERT_RE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/
const KEY_RE = /-----BEGIN (?:RSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |ENCRYPTED )?PRIVATE KEY-----/

function parseCert(pem, label) {
  const block = pemBlock(toStr(pem), CERT_RE)
  if (!block) throw new Error(`${label} : aucun bloc « BEGIN CERTIFICATE » trouvé dans le PEM.`)
  try { return forge.pki.certificateFromPem(block) } catch (e) {
    throw new Error(`${label} : certificat PEM invalide (${e.message}).`)
  }
}

function parseKey(pem, passphrase) {
  const text = toStr(pem)
  const block = pemBlock(text, KEY_RE)
  if (!block) throw new Error('Clé privée Apple : aucun bloc « PRIVATE KEY » trouvé dans le PEM.')
  const encrypted = /ENCRYPTED/.test(block)
  if (encrypted) {
    if (!passphrase) throw new Error('Clé privée Apple chiffrée : définissez APPLE_KEY_PASSPHRASE.')
    let key = null
    try { key = forge.pki.decryptRsaPrivateKey(block, passphrase) } catch { key = null }
    if (!key) throw new Error('Clé privée Apple : mot de passe incorrect (APPLE_KEY_PASSPHRASE) ou clé illisible.')
    return key
  }
  try { return forge.pki.privateKeyFromPem(block) } catch (e) {
    throw new Error(`Clé privée Apple : PEM invalide ou clé non RSA (${e.message}).`)
  }
}

/** Charge cert, clé et WWDR. Renvoie null si une pièce manque. */
export function loadAppleCredentials(appleCfg) {
  const { certPem, keyPem, keyPassphrase, wwdrPem } = appleCfg || {}
  if (!certPem || !keyPem || !wwdrPem) return null
  const cert = parseCert(certPem, 'Certificat Pass Type ID')
  const key = parseKey(keyPem, keyPassphrase)
  const wwdr = parseCert(wwdrPem, 'Certificat Apple WWDR')
  // Vérifie que la clé correspond bien au certificat
  const pub = cert.publicKey
  if (!pub.n || pub.n.compareTo(key.n) !== 0 || pub.e.compareTo(key.e) !== 0) {
    throw new Error('La clé privée ne correspond pas au certificat Pass Type ID.')
  }
  return { cert, key, wwdr }
}

/** Signe le manifest : PKCS#7 signedData détaché, SHA-256, DER. Renvoie un Buffer. */
export function signManifest(manifestBuffer, creds) {
  if (!creds) throw new Error('Signature Apple impossible : identifiants Apple absents.')
  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(Buffer.from(manifestBuffer).toString('binary'))
  p7.addCertificate(creds.cert)
  p7.addCertificate(creds.wwdr)
  p7.addSigner({
    key: creds.key,
    certificate: creds.cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest }, // calculé par forge
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  })
  p7.sign({ detached: true })
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary')
}
