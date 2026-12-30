export const PRICE_CENTS = 900;
export const CURRENCY = 'usd';
export const DEFAULT_PRICE_ID = 'price_1UsHKsJX7P4FcFtYsDQH1zHZ';
export const PRODUCT_ID = 'prod_Vu5VA8lPXBBCwp';
export const MAX_PAGES = 25;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PAGE_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_BATCH_BYTES = 40 * 1024 * 1024;
export const MAX_FIELDS = 20;
export const MAX_HINTS_CHARS = 500;
export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const DEFAULT_FIELDS = ['Date', 'Vendor', 'Invoice #', 'Total', 'Tax'];
export const PRIVACY_NOTICE =
  'Not for government IDs or medical documents. Uploaded files are deleted after processing.';
export const REFUND_COPY =
  "Digital downloads are non-refundable once delivered, except in cases of technical error or duplicate charge—email gwen@evecount.com and we'll make it right.";
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
export const MAX_EXTRACTION_ATTEMPTS = 3;
export const MAX_PENDING_ORDERS = 200;
export const PENDING_ORDER_TTL_MS = 2 * 60 * 60 * 1000;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMITS = {
  preview: 30,
  orders: 10,
  checkout: 10,
  success: 20,
  retry: 6,
};

export function stripePriceId() {
  return process.env.STRIPE_PRICE_ID?.trim() || DEFAULT_PRICE_ID;
}

export function geminiApiKey() {
  return process.env.GEMINI_API_KEY?.trim() || process.env.AI_API_KEY?.trim() || '';
}

export function stripeSecretKey() {
  return process.env.STRIPE_SECRET_KEY?.trim() || '';
}

export function isProductionHost() {
  return (process.env.CURSOR_APP_ID?.trim() ?? '') !== '' || process.env.NODE_ENV === 'production';
}

export function demoModeAllowed() {
  // Demo checkout is only for local preview. Published and production hosts must
  // take a real Stripe payment before any paid extraction runs.
  if (isProductionHost()) return false;
  return process.env.SCANFLOW_ALLOW_DEMO !== '0';
}
