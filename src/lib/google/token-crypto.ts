import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Cifra do refresh token do Google antes de ir para o banco (AES-256-GCM).
// A chave (GOOGLE_TOKEN_KEY, 32 bytes em base64) fica só no servidor da Vercel:
// quem lê o banco sozinho não consegue usar o token.

function keyFrom(raw: string | undefined) {
  const key = Buffer.from(raw ?? "", "base64");
  if (key.length !== 32) throw new Error("GOOGLE_TOKEN_KEY precisa ter 32 bytes em base64");
  return key;
}

export function encryptToken(plain: string, rawKey = process.env.GOOGLE_TOKEN_KEY) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(rawKey), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptToken(sealed: string, rawKey = process.env.GOOGLE_TOKEN_KEY) {
  const [v, iv, tag, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("token cifrado em formato desconhecido");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(rawKey), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
