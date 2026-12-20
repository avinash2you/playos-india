import {
  sessionPayloadSchema,
  type SessionPayload,
  type UserRole,
} from "@playos/validators";

export const SESSION_COOKIE_NAME = "playos_session";
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function resolveSessionSecret(overrideSecret?: string): string {
  const secret = overrideSecret ?? process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET environment variable (minimum 32 characters) is required",
    );
  }
  return secret;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + "=".repeat(padLen);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export interface SignSessionInput {
  userId: string;
  phone: string;
  role: UserRole;
}

/**
 * Signs an HMAC-SHA256 session token using Web Crypto (compatible with both
 * Node.js Route Handlers and Next.js Edge Middleware).
 */
export async function signSessionToken(
  input: SignSessionInput,
  options?: { secret?: string; ttlSeconds?: number; nowSeconds?: number },
): Promise<string> {
  const secret = resolveSessionSecret(options?.secret);
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = options?.ttlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;

  const payload: SessionPayload = sessionPayloadSchema.parse({
    userId: input.userId,
    phone: input.phone,
    role: input.role,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  });

  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payloadB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));

  return `${payloadB64}.${sigB64}`;
}

/**
 * Verifies a signed session token's HMAC-SHA256 signature and expiration.
 * Returns `null` for missing, malformed, tampered, or expired tokens.
 */
export async function verifySessionToken(
  token: string,
  options?: { secret?: string; nowSeconds?: number },
): Promise<SessionPayload | null> {
  if (!token || typeof token !== "string") {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return null;
  }

  let secret: string;
  try {
    secret = resolveSessionSecret(options?.secret);
  } catch {
    return null;
  }

  try {
    const key = await importHmacKey(secret);
    const expectedSigBuf = await globalThis.crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(payloadB64),
    );
    const expectedSig = new Uint8Array(expectedSigBuf);
    const providedSig = fromBase64Url(sigB64);

    if (!timingSafeEqualBytes(expectedSig, providedSig)) {
      return null;
    }

    const decodedJson = decoder.decode(fromBase64Url(payloadB64));
    const parsed = sessionPayloadSchema.safeParse(JSON.parse(decodedJson));
    if (!parsed.success) {
      return null;
    }

    const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (parsed.data.exp <= nowSeconds) {
      return null;
    }

    return parsed.data;
  } catch {
    return null;
  }
}

export interface SessionCookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
}

export function buildSessionCookieOptions(
  maxAge: number = DEFAULT_SESSION_TTL_SECONDS,
): SessionCookieOptions {
  const isProd =
    process.env.APP_ENV === "production" || process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export function buildLogoutCookieOptions(): SessionCookieOptions {
  return buildSessionCookieOptions(0);
}
