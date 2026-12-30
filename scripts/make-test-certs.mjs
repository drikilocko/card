// Génère des certificats de TEST (fausse CA « Test WWDR » + certificat Pass Type ID signé par elle).
// Ils servent uniquement à tester la chaîne de signature : un iPhone refusera les passes signés avec.
import forge from 'node-forge'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PASS_TYPE_ID = process.argv[2] || 'pass.com.example.wallet'
const out = resolve(import.meta.dirname, '..', 'certs')
mkdirSync(out, { recursive: true })

const serial = () => '01' + forge.util.bytesToHex(forge.random.getBytesSync(15))
const years = (d, n) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); return x }

function makeCert({ subject, issuer, publicKey, signKey, ca }) {
  const c = forge.pki.createCertificate()
  c.publicKey = publicKey
  c.serialNumber = serial()
  c.validity.notBefore = new Date(Date.now() - 60_000)
  c.validity.notAfter = years(new Date(), ca ? 10 : 1)
  c.setSubject(subject)
  c.setIssuer(issuer)
  c.setExtensions(ca
    ? [{ name: 'basicConstraints', cA: true, critical: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true }, { name: 'subjectKeyIdentifier' }]
    : [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, critical: true }, { name: 'extKeyUsage', clientAuth: true }, { name: 'subjectKeyIdentifier' }])
  c.sign(signKey, forge.md.sha256.create())
  return c
}

console.log('Génération des clés RSA 2048 bits…')
const caKeys = forge.pki.rsa.generateKeyPair(2048)
const passKeys = forge.pki.rsa.generateKeyPair(2048)

const caSubject = [
  { name: 'commonName', value: 'Test WWDR' },
  { name: 'organizationName', value: 'Test (non Apple)' },
  { name: 'countryName', value: 'FR' },
]
const ca = makeCert({ subject: caSubject, issuer: caSubject, publicKey: caKeys.publicKey, signKey: caKeys.privateKey, ca: true })

const leaf = makeCert({
  subject: [
    { name: 'commonName', value: `Pass Type ID: ${PASS_TYPE_ID}` },
    { shortName: 'UID', type: '0.9.2342.19200300.100.1.1', value: PASS_TYPE_ID },
    { name: 'organizationalUnitName', value: 'ABCDE12345' },
    { name: 'organizationName', value: 'Test (non Apple)' },
    { name: 'countryName', value: 'FR' },
  ],
  issuer: caSubject,
  publicKey: passKeys.publicKey,
  signKey: caKeys.privateKey,
})

writeFileSync(resolve(out, 'test-wwdr.pem'), forge.pki.certificateToPem(ca))
writeFileSync(resolve(out, 'test-pass-cert.pem'), forge.pki.certificateToPem(leaf))
writeFileSync(resolve(out, 'test-pass-key.pem'), forge.pki.privateKeyToPem(passKeys.privateKey))

console.log(`Écrit dans ${out} : test-wwdr.pem, test-pass-cert.pem, test-pass-key.pem`)
console.log('ATTENTION : certificats de TEST. Un iPhone refusera les passes signés avec ;')
console.log('ils servent seulement à tester la chaîne de signature. Pour un vrai pass, utilisez')
console.log('un certificat Pass Type ID et le WWDR G4 fournis par Apple (compte développeur).')
console.log('Pour les utiliser : APPLE_CERT_PEM=certs/test-pass-cert.pem APPLE_KEY_PEM=certs/test-pass-key.pem APPLE_WWDR_PEM=certs/test-wwdr.pem')
