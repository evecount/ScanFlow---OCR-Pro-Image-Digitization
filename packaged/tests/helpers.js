import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDb, getOrCreateSecret } from '../server/db.js';
import { createApp } from '../server/app.js';

export const TINY_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

export function samplePages(count = 1) {
  return Array.from({ length: count }, (_, index) => ({
    displayName: `invoice-${index + 1}.jpg`,
    mimeType: 'image/jpeg',
    imageBase64: TINY_JPEG,
  }));
}

export async function withServer(overrides = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'scanflow-'));
  const db = await createDb({
    sqlitePath: path.join(dir, 'test.sqlite'),
    tursoUrl: '',
    databaseUrl: '',
    allowSqliteOnHost: true,
  });
  const downloadSecret = await getOrCreateSecret(db, 'test-download-secret');
  const geminiCalls = [];
  const gemini = overrides.gemini || {
    enabled: true,
    async extractPage(args) {
      geminiCalls.push(args);
      const values = {};
      for (const field of args.fields) values[field] = `extracted-${field}`;
      return values;
    },
  };
  const stripeCalls = [];
  const stripe =
    overrides.stripe === undefined
      ? {
          checkout: {
            sessions: {
              async create(params) {
                stripeCalls.push({ type: 'create', params });
                return {
                  id: 'cs_test_123',
                  url: 'https://checkout.stripe.test/pay/cs_test_123',
                };
              },
              async retrieve(id) {
                stripeCalls.push({ type: 'retrieve', id });
                return {
                  id,
                  payment_status: 'paid',
                  amount_total: 900,
                  currency: 'usd',
                  metadata: { orderId: overrides.orderIdFromSession || globalThis.__scanflowOrderId },
                  payment_intent: 'pi_test_123',
                  customer_details: { email: 'buyer@example.com' },
                };
              },
            },
          },
          webhooks: {
            constructEvent(raw, signature, secret) {
              if (signature !== 'valid' || secret !== 'whsec_test') {
                throw new Error('bad signature');
              }
              return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
            },
          },
        }
      : overrides.stripe;

  const app = createApp({
    db,
    gemini,
    stripe,
    downloadSecret,
    serveClient: false,
  });

  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    db,
    geminiCalls,
    stripeCalls,
    baseUrl,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}

export async function jsonFetch(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}
