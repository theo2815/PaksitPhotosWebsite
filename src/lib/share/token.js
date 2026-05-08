import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const SHARE_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const BCRYPT_ROUNDS = 12;

export const SHARE_SESSION_COOKIE = 'share_session';

function getSessionSecret() {
  const secret = process.env.SHARE_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SHARE_SESSION_SECRET must be set to a string of at least 32 characters');
  }
  return secret;
}

export function generateShareToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export async function hashPasscode(plain) {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPasscode(plain, hash) {
  if (!plain || !hash) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/**
 * Sign a session cookie binding the share token. Cookie value format:
 *   `${token}.${exp}.${sig}`
 * The HMAC binds (token, exp), so a session cookie minted for token A
 * cannot be replayed against token B (rotation invalidates old sessions).
 */
export function signShareSession(shareToken, ttlMs = SHARE_SESSION_TTL_MS) {
  const exp = Date.now() + ttlMs;
  const payload = `${shareToken}.${exp}`;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${shareToken}.${exp}.${sig}`;
}

export function verifyShareSession(cookieValue, expectedToken) {
  if (!cookieValue || typeof cookieValue !== 'string') return false;
  const parts = cookieValue.split('.');
  if (parts.length !== 3) return false;

  const [token, expStr, sig] = parts;
  if (token !== expectedToken) return false;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${token}.${exp}`)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const SHARE_SESSION_COOKIE_TTL_SECONDS = SHARE_SESSION_TTL_MS / 1000;
