// Utilitaires de test : certificats et clés générés à la volée (jamais écrits dans le dépôt).
import forge from 'node-forge'
import { generateKeyPairSync } from 'node:crypto'

export const rsaPem = () => generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})

function cert(subject, issuer, publicKeyPem, signKeyPem, ca) {
  const c = forge.pki.createCertificate()
  c.publicKey = forge.pki.publicKeyFromPem(publicKeyPem)
  c.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(8))
  c.validity.notBefore = new Date(Date.now() - 60_000)
  c.validity.notAfter = new Date(Date.now() + 86_400_000)
  c.setSubject(subject)
  c.setIssuer(issuer)
  c.setExtensions(ca ? [{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true }] : [{ name: 'keyUsage', digitalSignature: true }])
  c.sign(forge.pki.privateKeyFromPem(signKeyPem), forge.md.sha256.create())
  return forge.pki.certificateToPem(c)
}

/** Fausse CA WWDR + certificat Pass Type ID signé par elle. */
export function makeTestAppleCerts() {
  const caKeys = rsaPem(), leafKeys = rsaPem()
  const caSubj = [{ name: 'commonName', value: 'Test WWDR' }]
  const wwdrPem = cert(caSubj, caSubj, caKeys.publicKey, caKeys.privateKey, true)
  const certPem = cert([{ name: 'commonName', value: 'Pass Type ID: pass.test' }], caSubj, leafKeys.publicKey, caKeys.privateKey, false)
  return { certPem, keyPem: leafKeys.privateKey, wwdrPem }
}
