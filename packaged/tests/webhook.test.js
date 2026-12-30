import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonFetch, samplePages, withServer } from './helpers.js';

test('webhook verification fulfills a paid checkout and ignores duplicates', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  const ctx = await withServer();
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: ['Vendor'],
        pages: samplePages(1),
      }),
    });
    const event = {
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_123',
          payment_status: 'paid',
          amount_total: 900,
          currency: 'usd',
          metadata: { orderId: created.data.orderId },
          payment_intent: 'pi_test_123',
        },
      },
    };
    const first = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 'valid' },
      body: JSON.stringify(event),
    });
    assert.equal(first.status, 200);
    const order = await ctx.db.get('SELECT status, extraction_json FROM orders WHERE id = ?', [created.data.orderId]);
    assert.equal(order.status, 'delivered');
    assert.match(order.extraction_json, /extracted-Vendor/);

    const second = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 'valid' },
      body: JSON.stringify(event),
    });
    const payload = await second.json();
    assert.equal(payload.duplicate, true);
  } finally {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await ctx.close();
  }
});

test('refund webhook revokes a delivered order', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  const ctx = await withServer();
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: ['Vendor'],
        pages: samplePages(1),
      }),
    });
    await ctx.db.run(
      'UPDATE orders SET status = ?, stripe_payment_intent = ?, extraction_json = ? WHERE id = ?',
      ['delivered', 'pi_refund', JSON.stringify([{ displayName: 'a', values: { Vendor: 'X' } }]), created.data.orderId],
    );
    const event = {
      id: 'evt_refund',
      type: 'charge.refunded',
      data: { object: { payment_intent: 'pi_refund' } },
    };
    const response = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 'valid' },
      body: JSON.stringify(event),
    });
    assert.equal(response.status, 200);
    const order = await ctx.db.get('SELECT status, extraction_json FROM orders WHERE id = ?', [created.data.orderId]);
    assert.equal(order.status, 'refunded');
    assert.equal(order.extraction_json, null);
  } finally {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await ctx.close();
  }
});

test('invalid webhook signatures are rejected', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  const ctx = await withServer();
  try {
    const response = await fetch(`${ctx.baseUrl}/api/webhooks/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 'nope' },
      body: JSON.stringify({ id: 'evt_bad' }),
    });
    assert.equal(response.status, 400);
  } finally {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await ctx.close();
  }
});
