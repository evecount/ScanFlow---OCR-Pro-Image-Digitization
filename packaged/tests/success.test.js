import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonFetch, samplePages, withServer } from './helpers.js';

async function paidOrder(ctx) {
  const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: ['Date', 'Vendor', 'Total'],
      pages: samplePages(2),
    }),
  });
  globalThis.__scanflowOrderId = created.data.orderId;
  await jsonFetch(`${ctx.baseUrl}/api/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: created.data.orderId,
      accessToken: created.data.accessToken,
    }),
  });
  return created.data;
}

test('success verifies payment, extracts once, deletes files, and serves CSV', async () => {
  const ctx = await withServer();
  try {
    const order = await paidOrder(ctx);
    const first = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_123`);
    assert.equal(first.response.status, 200);
    assert.equal(first.data.extraction.length, 2);
    assert.equal(first.data.extraction[0].values.Vendor, 'extracted-Vendor');
    assert.equal(ctx.geminiCalls.length, 2);

    const second = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_123`);
    assert.equal(second.response.status, 200);
    assert.equal(second.data.reused, true);
    assert.equal(ctx.geminiCalls.length, 2);

    const pages = await ctx.db.all('SELECT image_b64 FROM order_pages WHERE order_id = ?', [order.orderId]);
    assert.equal(pages.every((page) => page.image_b64 == null), true);

    const csvResponse = await fetch(
      `${ctx.baseUrl}/api/orders/${order.orderId}/csv?delivery_token=${encodeURIComponent(first.data.deliveryToken)}`,
    );
    const csv = await csvResponse.text();
    assert.equal(csvResponse.status, 200);
    assert.match(csv, /extracted-Vendor/);
  } finally {
    await ctx.close();
  }
});

test('success rejects unpaid or mismatched Stripe sessions', async () => {
  const ctx = await withServer({
    stripe: {
      checkout: {
        sessions: {
          async create() {
            return { id: 'cs_test_bad', url: 'https://checkout.stripe.test/pay' };
          },
          async retrieve() {
            return {
              id: 'cs_test_bad',
              payment_status: 'unpaid',
              amount_total: 900,
              currency: 'usd',
              metadata: { orderId: globalThis.__scanflowOrderId },
            };
          },
        },
      },
      webhooks: { constructEvent() { throw new Error('unused'); } },
    },
  });
  try {
    await paidOrder(ctx);
    const result = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_bad`);
    assert.equal(result.response.status, 402);
  } finally {
    await ctx.close();
  }
});

test('failed extraction can be retried without paying again', async () => {
  let attempts = 0;
  const ctx = await withServer({
    gemini: {
      enabled: true,
      async extractPage({ fields }) {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary vision failure');
        const values = {};
        for (const field of fields) values[field] = `retry-${field}`;
        return values;
      },
    },
  });
  try {
    const order = await paidOrder(ctx);
    const failed = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_123`);
    assert.equal(failed.response.status, 502);

    const retried = await jsonFetch(`${ctx.baseUrl}/api/orders/${order.orderId}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: order.accessToken }),
    });
    assert.equal(retried.response.status, 200);
    assert.equal(retried.data.extraction[0].values.Vendor, 'retry-Vendor');

    const bareCsv = await fetch(`${ctx.baseUrl}/api/orders/${order.orderId}/csv?session_id=cs_test_123`);
    assert.equal(bareCsv.status, 403);
  } finally {
    await ctx.close();
  }
});
