import crypto from "node:crypto";

export interface QrTicketPayload {
  bookingId: string;
  courtId: string;
  slotDate: string;
  startTime: string;
}

const DEV_FALLBACK_QR_HMAC_SECRET =
  "playos-dev-qr-hmac-secret-do-not-use-in-production-32chars";

export function getQrHmacSecret(rawEnv: NodeJS.ProcessEnv = process.env): string {
  const configured = rawEnv.QR_HMAC_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (rawEnv.APP_ENV === "production") {
    throw new Error("QR_HMAC_SECRET is required in production.");
  }
  return DEV_FALLBACK_QR_HMAC_SECRET;
}

function canonicalPayloadString(payload: QrTicketPayload): string {
  const normalizedTime = payload.startTime.trim().slice(0, 5);
  return `${payload.bookingId.trim()}:${payload.courtId.trim()}:${payload.slotDate.trim()}:${normalizedTime}`;
}

/**
 * Generates a 64-char hex HMAC-SHA256 signature for `{ bookingId, courtId, slotDate, startTime }`.
 */
export function signBookingQrHmac(
  payload: QrTicketPayload,
  secret: string = getQrHmacSecret(),
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(canonicalPayloadString(payload))
    .digest("hex");
}

/**
 * Constant-time HMAC verification rejecting tampered payloads or signatures.
 */
export function verifyBookingQrHmac(
  payload: QrTicketPayload,
  providedHmac: string,
  secret: string = getQrHmacSecret(),
): boolean {
  const normalized = providedHmac.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  const expected = signBookingQrHmac(payload, secret).toLowerCase();
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(normalized, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Encodes signed payload into a compact base64url QR token string.
 */
export function encodeBookingQrToken(
  payload: QrTicketPayload,
  secret: string = getQrHmacSecret(),
): string {
  const normalizedPayload: QrTicketPayload = {
    bookingId: payload.bookingId.trim(),
    courtId: payload.courtId.trim(),
    slotDate: payload.slotDate.trim(),
    startTime: payload.startTime.trim().slice(0, 5),
  };
  const sig = signBookingQrHmac(normalizedPayload, secret);
  return Buffer.from(
    JSON.stringify({ ...normalizedPayload, sig }),
    "utf8",
  ).toString("base64url");
}

/**
 * Decodes and cryptographically verifies a scanned QR token string.
 * Returns null if malformed or tampered.
 */
export function verifyBookingQrToken(
  token: string,
  secret: string = getQrHmacSecret(),
): (QrTicketPayload & { hmac: string }) | null {
  try {
    const jsonStr = Buffer.from(token.trim(), "base64url").toString("utf8");
    const parsed = JSON.parse(jsonStr) as Partial<QrTicketPayload> & {
      sig?: string;
    };
    if (
      !parsed.bookingId ||
      !parsed.courtId ||
      !parsed.slotDate ||
      !parsed.startTime ||
      !parsed.sig
    ) {
      return null;
    }
    const payload: QrTicketPayload = {
      bookingId: parsed.bookingId,
      courtId: parsed.courtId,
      slotDate: parsed.slotDate,
      startTime: parsed.startTime,
    };
    if (!verifyBookingQrHmac(payload, parsed.sig, secret)) {
      return null;
    }
    return { ...payload, hmac: parsed.sig };
  } catch {
    return null;
  }
}

/**
 * Generates deterministic finder-patterned 21x21 SVG QR matrix data
 * for crisp local vector rendering without external image services.
 */
export function buildBookingQrSvgMatrix(token: string, size = 21): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  const drawFinder = (top: number, left: number) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[top + r]![left + c] = isBorder || isCenter;
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  const digest = crypto.createHash("sha256").update(token).digest();
  let bitIndex = 0;

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) {
        continue;
      }
      const byte = digest[Math.floor(bitIndex / 8) % digest.length] ?? 0;
      const bit = (byte >> (bitIndex % 8)) & 1;
      grid[r]![c] = bit === 1;
      bitIndex += 1;
    }
  }

  return grid;
}
