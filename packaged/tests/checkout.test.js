import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonFetch, samplePages, withServer } from './helpers.js';

test('checkout uses server-side price, payment mode, and order metadata only', async () => {
  const ctx = await withServer();
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: ['Date', 'Vendor', 'Total'],
        pages: samplePages(1),
      }),
    });
    assert.equal(created.response.status, 200);
    globalThis.__scanflowOrderId = created.data.orderId;

    const checkout = await jsonFetch(`${ctx.baseUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        host: 'scanflow.test',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        orderId: created.data.orderId,
        accessToken: created.data.accessToken,
      }),
    });
    assert.equal(checkout.response.status, 200);
    assert.equal(checkout.data.url, 'https://checkout.stripe.test/pay/cs_test_123');

    const createCall = ctx.stripeCalls.find((call) => call.type === 'create');
    assert.equal(createCall.params.mode, 'payment');
    assert.equal(createCall.params.line_items[0].price, 'price_1UsHKsJX7P4FcFtYsDQH1zHZ');
    assert.deepEqual(createCall.params.metadata, { orderId: created.data.orderId });
    assert.equal(createCall.params.payment_method_types, undefined);
    assert.match(createCall.params.success_url, /\/success\?session_id=\{CHECKOUT_SESSION_ID\}$/);
    assert.match(createCall.params.cancel_url, /canceled=1/);
    assert.match(createCall.params.integration_identifier, /^scanflow_checkout_[a-z]{8}$/);
    assert.equal(ctx.geminiCalls.length, 0);
  } finally {
    await ctx.close();
  }
});

test('order creation enforces the 25 page cap over HTTP', async () => {
  const ctx = await withServer();
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: ['Date'],
        pages: samplePages(26),
      }),
    });
    assert.equal(created.response.status, 400);
    assert.match(created.data.error, /25 pages/);
  } finally {
    await ctx.close();
  }
});
