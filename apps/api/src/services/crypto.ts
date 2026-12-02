import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  scrypt,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from "node:crypto";
import type { Bindings } from "../env";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 32 * 1024 * 1024;

// Pre-computed dummy scrypt hash used for constant-time rejection when a user email is not found.
const DUMMY_SCRYPT_SALT = "00112233445566778899aabbccddeeff";
const DUMMY_SCRYPT_KEY =
  "4d8b3f5f8f9b0a1c2d3e4f5061728394a5b6c7d8e9f00112233445566778899aaabbbcccdddeeefff00112233445566778899aabbccddeeff0011223344556677";
const DUMMY_SCRYPT_HASH = `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${DUMMY_SCRYPT_SALT}$${DUMMY_SCRYPT_KEY}`;

// ASN.1 PKCS#8 header for raw 32-byte Ed25519 private seed
const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex"
);

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function scryptHash(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(secret, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function scryptVerify(
  secret: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  const candidate = storedHash ?? DUMMY_SCRYPT_HASH;
  const parts = candidate.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const expectedHex = parts[5];

  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    !saltHex ||
    !expectedHex
  ) {
    return false;
  }

  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");
  if (salt.length === 0 || expected.length === 0) {
    return false;
  }

  const derived = await scryptAsync(secret, salt, expected.length, {
    N: n,
    r,
    p,
    maxmem: SCRYPT_MAXMEM,
  });

  if (derived.length !== expected.length) {
    return false;
  }

  const matched = timingSafeEqual(derived, expected);
  return storedHash ? matched : false;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Hex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

export function hashClientIp(ip: string, pepper: string): string {
  const key = pepper && pepper.length > 0 ? pepper : "alethia-missing-pepper";
  return hmacSha256Hex(key, ip.trim());
}

export function randomTokenHex(byteLength = 32): string {
  return randomBytes(byteLength).toString("hex");
}

export function generatePin6(): string {
  const limit = 4_294_000_000;
  const buf = new Uint32Array(1);
  let value = limit;
  while (value >= limit) {
    crypto.getRandomValues(buf);
    value = buf[0] ?? limit;
  }
  return String(value % 1_000_000).padStart(6, "0");
}

export function generateRecoveryCodes(count = 8): string[] {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(10);
    let raw = "";
    for (let j = 0; j < 10; j++) {
      const byte = bytes[j] ?? 0;
      raw += alphabet[byte % alphabet.length];
    }
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[-\s]+/g, "").toUpperCase();
}

export function generateCertificateNumber(watYear: number): string {
  const entropyHex = randomBytes(8).toString("hex").toUpperCase();
  return `ALT-${watYear}-${entropyHex}`;
}

function deriveAesKey(rawKey: string): Buffer {
  if (!rawKey || rawKey.trim().length === 0) {
    throw new Error("MFA_ENCRYPTION_KEY is required");
  }
  if (/^[0-9a-fA-F]{64}$/.test(rawKey.trim())) {
    return Buffer.from(rawKey.trim(), "hex");
  }
  return createHash("sha256").update(rawKey, "utf8").digest();
}

export function encryptMfaSecret(plaintextSecret: string, encryptionKey: string): string {
  const key = deriveAesKey(encryptionKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintextSecret, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptMfaSecret(ciphertext: string, encryptionKey: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Malformed MFA ciphertext");
  }
  const ivHex = parts[1];
  const tagHex = parts[2];
  const dataHex = parts[3];
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Incomplete MFA ciphertext");
  }

  const key = deriveAesKey(encryptionKey);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function getSigningPrivateKey(env: Pick<Bindings, "ENVIRONMENT" | "CERT_SIGNING_PRIVATE_KEY">): KeyObject {
  const configured = env.CERT_SIGNING_PRIVATE_KEY?.trim();
  if (configured && configured.length > 0) {
    if (configured.includes("BEGIN PRIVATE KEY")) {
      return createPrivateKey({ key: configured, format: "pem" });
    }
    return createPrivateKey({
      key: Buffer.from(configured, "base64"),
      format: "der",
      type: "pkcs8",
    });
  }

  if (env.ENVIRONMENT !== "development") {
    throw new Error("CERT_SIGNING_PRIVATE_KEY must be configured outside development");
  }

  // Deterministic development Ed25519 key fallback (strictly development only)
  const devSeed = createHash("sha256")
    .update("alethia-dev-ed25519-cert-key-v1")
    .digest();
  const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, devSeed]);
  return createPrivateKey({ key: pkcs8Der, format: "der", type: "pkcs8" });
}

export interface CertificateSignaturePayload {
  certificateNumber: string;
  assessmentId: string;
  officerServiceNumber: string;
  result: string;
  clinicianId: string;
  signedAt: string;
  validUntil: string;
}

export function buildCanonicalCertPayload(payload: CertificateSignaturePayload): string {
  return [
    "ALETHIA-CERT-V1",
    payload.certificateNumber,
    payload.assessmentId,
    payload.officerServiceNumber,
    payload.result,
    payload.clinicianId,
    payload.signedAt,
    payload.validUntil,
  ].join("|");
}

export function signCertificatePayload(
  payload: CertificateSignaturePayload,
  env: Pick<Bindings, "ENVIRONMENT" | "CERT_SIGNING_PRIVATE_KEY">
): string {
  const privateKey = getSigningPrivateKey(env);
  const canonical = buildCanonicalCertPayload(payload);
  const sig = sign(null, Buffer.from(canonical, "utf8"), privateKey);
  return sig.toString("base64");
}

export function verifyCertificateSignature(
  payload: CertificateSignaturePayload,
  signatureB64: string,
  env: Pick<Bindings, "ENVIRONMENT" | "CERT_SIGNING_PRIVATE_KEY">
): boolean {
  const privateKey = getSigningPrivateKey(env);
  const publicKey = createPublicKey(privateKey);
  const canonical = buildCanonicalCertPayload(payload);
  return verify(
    null,
    Buffer.from(canonical, "utf8"),
    publicKey,
    Buffer.from(signatureB64, "base64")
  );
}
