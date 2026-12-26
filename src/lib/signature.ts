import { createHmac, timingSafeEqual } from "crypto";

export interface SignResult {
  timestamp: number;
  signature: string;
  headerValue: string;
  body: string;
}

/**
 * Signs a payload using HMAC-SHA256 with timestamp prepended to prevent replay attacks.
 * Format:
 *   signedPayload = `${timestamp}.${body}`
 *   signature = HMAC-SHA256(secret, signedPayload) in hex
 *   headerValue = `t=${timestamp},v1=${signature}`
 */
export function signPayload(secret: string, payload: Record<string, unknown> | object): SignResult {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signedPayload = `${timestamp}.${body}`;
  const signature = createHmac("sha256", secret).update(signedPayload).digest("hex");
  const headerValue = `t=${timestamp},v1=${signature}`;

  return {
    timestamp,
    signature,
    headerValue,
    body,
  };
}

/**
 * Verifies that the headerValue matches the HMAC signature of rawBody with the given secret.
 * Rejects if timestamp is older or newer than toleranceSec (default 300s).
 */
export function verifySignature(
  secret: string,
  rawBody: string,
  headerValue: string,
  toleranceSec = 300
): boolean {
  if (!headerValue || !secret) {
    return false;
  }

  // Parse t and v1 from header e.g. "t=1700000000,v1=abcdef..."
  const parts = headerValue.split(",").reduce((acc, part) => {
    const [key, ...rest] = part.trim().split("=");
    if (key && rest.length > 0) {
      acc[key] = rest.join("=");
    }
    return acc;
  }, {} as Record<string, string>);

  const tStr = parts["t"];
  const signature = parts["v1"];

  if (!tStr || !signature) {
    return false;
  }

  const timestamp = parseInt(tStr, 10);
  if (isNaN(timestamp)) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > toleranceSec) {
    return false;
  }

  const expectedSignature = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");

  const sigBuf = Buffer.from(signature, "hex");
  const expectedBuf = Buffer.from(expectedSignature, "hex");

  if (sigBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(sigBuf, expectedBuf);
}
