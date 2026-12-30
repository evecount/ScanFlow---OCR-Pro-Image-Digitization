import crypto from 'node:crypto';

export function randomId(prefix = '') {
  return `${prefix}${crypto.randomBytes(16).toString('hex')}`;
}

export function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hmacSign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function timingSafeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function createDeliveryToken(secret, orderId) {
  return hmacSign(secret, `delivery:${orderId}`);
}

export function createDownloadToken(secret, orderId, expiresAt) {
  const payload = `${orderId}.${expiresAt}`;
  return `${payload}.${hmacSign(secret, payload)}`;
}

export function verifyDownloadToken(secret, token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [orderId, expiresAt, signature] = parts;
  const payload = `${orderId}.${expiresAt}`;
  if (!timingSafeEqual(hmacSign(secret, payload), signature)) return null;
  if (Number(expiresAt) < Date.now()) return null;
  return { orderId, expiresAt: Number(expiresAt) };
}

export function verifyResendSignature({ secret, payload, headers }) {
  if (!secret) return false;
  const id = headers['svix-id'] || headers['webhook-id'];
  const timestamp = headers['svix-timestamp'] || headers['webhook-timestamp'];
  const signatureHeader = headers['svix-signature'] || headers['webhook-signature'];
  if (!id || !timestamp || !signatureHeader) return false;
  const ageMs = Math.abs(Date.now() - Number(timestamp) * 1000);
  if (!Number.isFinite(ageMs) || ageMs > 5 * 60 * 1000) return false;
  const signed = `${id}.${timestamp}.${payload}`;
  const expected = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(signed).digest('base64');
  const candidates = String(signatureHeader)
    .split(' ')
    .map((part) => part.replace(/^v1,/, '').trim())
    .filter(Boolean);
  return candidates.some((candidate) => timingSafeEqual(candidate, expected));
}
