import Stripe from 'stripe';
import { CURRENCY, PRICE_CENTS, stripePriceId, stripeSecretKey } from './config.js';

export function createStripeClient(overrides = {}) {
  if (overrides.client) return overrides.client;
  const key = overrides.secretKey ?? stripeSecretKey();
  if (!key) return null;
  return new Stripe(key, { apiVersion: '2026-12-16.endive' });
}

export function requestBaseUrl(req) {
  const configured = process.env.APP_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader)?.split(',')[0]?.trim()
    || req.protocol
    || 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)?.split(',')[0]?.trim();
  if (!host) {
    throw Object.assign(new Error('Unable to determine the public host for checkout redirects.'), { status: 500 });
  }
  return `${proto}://${host}`;
}

export function randomIntegrationSuffix() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export async function createCheckoutSession({ stripe, orderId, baseUrl }) {
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{ price: stripePriceId(), quantity: 1 }],
    success_url: `${baseUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/?canceled=1&order_id=${encodeURIComponent(orderId)}`,
    metadata: { orderId },
    integration_identifier: `scanflow_checkout_${randomIntegrationSuffix()}`,
  });
  return session;
}

export function assertPaidSession(session, orderId) {
  if (!session) {
    throw Object.assign(new Error('Checkout session was not found.'), { status: 404 });
  }
  if (session.payment_status !== 'paid') {
    throw Object.assign(new Error('Payment is not complete yet.'), { status: 402 });
  }
  if (session.amount_total !== PRICE_CENTS) {
    throw Object.assign(new Error('Payment amount did not match this product.'), { status: 402 });
  }
  if (session.currency !== CURRENCY) {
    throw Object.assign(new Error('Payment currency did not match this product.'), { status: 402 });
  }
  const sessionOrderId = session.metadata?.orderId;
  if (sessionOrderId && sessionOrderId !== orderId) {
    throw Object.assign(new Error('Checkout session does not match this order.'), { status: 403 });
  }
}
