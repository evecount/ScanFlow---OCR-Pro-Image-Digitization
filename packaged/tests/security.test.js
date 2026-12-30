import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonFetch, samplePages, withServer } from './helpers.js';
import { demoModeAllowed } from '../server/config.js';
import { resetRateLimits } from '../server/rateLimit.js';

test('published hosts cannot use demo checkout', async () => {
  const previousAppId = process.env.CURSOR_APP_ID;
  process.env.CURSOR_APP_ID = 'app_test_scanflow';
  resetRateLimits();
  const ctx = await withServer({ stripe: null });
  try {
    assert.equal(demoModeAllowed(), false);
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: ['Vendor'], pages: samplePages(1) }),
    });
    const checkout = await jsonFetch(`${ctx.baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: created.data.orderId,
        accessToken: created.data.accessToken,
      }),
    });
    assert.equal(checkout.response.status, 503);
    const demoSuccess = await jsonFetch(
      `${ctx.baseUrl}/api/success?session_id=${encodeURIComponent(`cs_demo_${created.data.orderId}`)}`,
    );
    assert.equal(demoSuccess.response.status, 403);
    assert.equal(ctx.geminiCalls.length, 0);
  } finally {
    if (previousAppId == null) delete process.env.CURSOR_APP_ID;
    else process.env.CURSOR_APP_ID = previousAppId;
    await ctx.close();
  }
});

test('CSV download rejects a bare checkout session id', async () => {
  resetRateLimits();
  const ctx = await withServer();
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: ['Vendor'], pages: samplePages(1) }),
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
    const success = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_123`);
    assert.equal(success.response.status, 200);
    assert.ok(success.data.deliveryToken);

    const leaked = await fetch(`${ctx.baseUrl}/api/orders/${created.data.orderId}/csv?session_id=cs_test_123`);
    assert.equal(leaked.status, 403);

    const allowed = await fetch(
      `${ctx.baseUrl}/api/orders/${created.data.orderId}/csv?delivery_token=${encodeURIComponent(success.data.deliveryToken)}`,
    );
    assert.equal(allowed.status, 200);
  } finally {
    await ctx.close();
  }
});

test('paid extraction retries stop after the cap', async () => {
  resetRateLimits();
  const ctx = await withServer({
    gemini: {
      enabled: true,
      async extractPage() {
        throw new Error('vision down');
      },
    },
  });
  try {
    const created = await jsonFetch(`${ctx.baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: ['Vendor'], pages: samplePages(1) }),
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

    const first = await jsonFetch(`${ctx.baseUrl}/api/success?session_id=cs_test_123`);
    assert.equal(first.response.status, 502);

    for (let i = 0; i < 2; i += 1) {
      const retry = await jsonFetch(`${ctx.baseUrl}/api/orders/${created.data.orderId}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: created.data.accessToken }),
      });
      assert.equal(retry.response.status, 502);
    }

    const capped = await jsonFetch(`${ctx.baseUrl}/api/orders/${created.data.orderId}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: created.data.accessToken }),
    });
    assert.equal(capped.response.status, 429);
  } finally {
    await ctx.close();
  }
});
