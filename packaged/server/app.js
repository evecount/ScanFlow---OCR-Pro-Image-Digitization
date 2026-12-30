import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import {
  DEFAULT_FIELDS,
  MAX_FILE_BYTES,
  MAX_PAGES,
  MAX_PENDING_ORDERS,
  PENDING_ORDER_TTL_MS,
  PRIVACY_NOTICE,
  RATE_LIMITS,
  REFUND_COPY,
  demoModeAllowed,
} from './config.js';
import { assertBatchLimits } from './limits.js';
import { buildSamplePreview } from './preview.js';
import { createGeminiClient } from './gemini.js';
import {
  assertPaidSession,
  createCheckoutSession,
  createStripeClient,
  requestBaseUrl,
} from './stripe.js';
import {
  extractionCsv,
  fulfillOrder,
  loadOrder,
  loadPages,
  markPaid,
  parseExtraction,
  revokeOrder,
} from './fulfill.js';
import {
  createDeliveryToken,
  randomId,
  randomToken,
  sha256,
  timingSafeEqual,
  verifyDownloadToken,
  verifyResendSignature,
} from './tokens.js';
import { rateLimit } from './rateLimit.js';

const root = path.dirname(fileURLToPath(import.meta.url));

function jsonError(res, error) {
  const status = error.status || 500;
  res.status(status).json({ error: error.message || 'Something went wrong.' });
}

function requireAccess(order, token) {
  if (!order) {
    throw Object.assign(new Error('Order not found.'), { status: 404 });
  }
  if (!token || !timingSafeEqual(sha256(token), order.access_token_hash)) {
    throw Object.assign(new Error('This order link is not valid.'), { status: 403 });
  }
}

function requireDelivery(order, token) {
  if (!order) {
    throw Object.assign(new Error('Order not found.'), { status: 404 });
  }
  if (!token || !order.delivery_token_hash || !timingSafeEqual(sha256(token), order.delivery_token_hash)) {
    throw Object.assign(new Error('This order link is not valid.'), { status: 403 });
  }
}

async function expireStalePendingOrders(db) {
  const cutoff = new Date(Date.now() - PENDING_ORDER_TTL_MS).toISOString();
  const stale = await db.all(
    `SELECT id FROM orders WHERE status IN ('pending', 'checkout') AND created_at < ?`,
    [cutoff],
  );
  for (const row of stale) {
    await db.run('UPDATE order_pages SET image_b64 = NULL WHERE order_id = ?', [row.id]);
    await db.run('UPDATE orders SET status = ?, files_deleted_at = ? WHERE id = ?', [
      'expired',
      new Date().toISOString(),
      row.id,
    ]);
  }
}

export function createApp({ db, gemini, stripe, downloadSecret, serveClient = true } = {}) {
  const app = express();
  const geminiClient = gemini || createGeminiClient();
  const stripeClient = stripe === undefined ? createStripeClient() : stripe;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
      const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
      if (!secret) {
        res.status(503).json({ error: 'Webhook secret is not configured.' });
        return;
      }
      if (!stripeClient) {
        res.status(503).json({ error: 'Stripe is not configured.' });
        return;
      }
      const signature = req.headers['stripe-signature'];
      const event = stripeClient.webhooks.constructEvent(req.body, signature, secret);
      const seen = await db.get('SELECT id FROM webhook_events WHERE id = ?', [event.id]);
      if (seen) {
        res.json({ received: true, duplicate: true });
        return;
      }

      if (
        event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded'
      ) {
        const session = event.data.object;
        if (session.payment_status === 'paid') {
          const orderId = session.metadata?.orderId;
          const order = orderId ? await loadOrder(db, orderId) : null;
          if (order) {
            assertPaidSession(session, order.id);
            await markPaid(db, order, session);
            await fulfillOrder({
              db,
              gemini: geminiClient,
              orderId: order.id,
              downloadSecret,
              baseUrl: process.env.APP_BASE_URL?.replace(/\/$/, '') || '',
            }).catch(() => undefined);
          }
        }
      }

      if (event.type === 'charge.refunded' || event.type === 'charge.refund.updated') {
        const charge = event.data.object;
        const paymentIntent = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
        if (paymentIntent) {
          const order = await db.get('SELECT * FROM orders WHERE stripe_payment_intent = ?', [paymentIntent]);
          if (order) await revokeOrder(db, order.id);
        }
      }

      await db.run('INSERT INTO webhook_events (id, processed_at) VALUES (?, ?)', [
        event.id,
        new Date().toISOString(),
      ]);
      res.json({ received: true });
    } catch (error) {
      res.status(400).json({ error: 'Webhook verification failed.' });
    }
  });

  app.post('/api/webhooks/resend', express.raw({ type: 'application/json' }), async (req, res) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({ error: 'Resend webhook secret is not configured.' });
      return;
    }
    const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
    const ok = verifyResendSignature({ secret, payload, headers: req.headers });
    if (!ok) {
      res.status(400).json({ error: 'Invalid Resend signature.' });
      return;
    }
    res.json({ received: true });
  });

  app.use(express.json({ limit: '45mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      maxPages: MAX_PAGES,
      maxFileBytes: MAX_FILE_BYTES,
      paymentsConfigured: Boolean(stripeClient),
      visionConfigured: geminiClient.enabled,
      demoCheckout: !stripeClient && demoModeAllowed(),
      privacyNotice: PRIVACY_NOTICE,
      refundCopy: REFUND_COPY,
      defaultFields: DEFAULT_FIELDS,
    });
  });

  app.post('/api/preview', rateLimit('preview', RATE_LIMITS.preview), (req, res) => {
    try {
      const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
      if (pages.length === 0) {
        throw Object.assign(new Error('Upload at least one page.'), { status: 400 });
      }
      if (pages.length > MAX_PAGES) {
        throw Object.assign(new Error(`A batch can include at most ${MAX_PAGES} pages.`), { status: 400 });
      }
      const fields = (req.body?.fields?.length ? req.body.fields : DEFAULT_FIELDS)
        .map((field) => String(field || '').trim())
        .filter(Boolean);
      if (!fields.length) {
        throw Object.assign(new Error('Define at least one extraction field.'), { status: 400 });
      }
      res.json(
        buildSamplePreview(
          fields,
          pages.map((page, index) => ({ displayName: String(page?.displayName || `Page ${index + 1}`) })),
        ),
      );
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.post('/api/orders', rateLimit('orders', RATE_LIMITS.orders), async (req, res) => {
    try {
      await expireStalePendingOrders(db);
      const pending = await db.get(
        `SELECT COUNT(*) AS count FROM orders WHERE status IN ('pending', 'checkout')`,
      );
      if (Number(pending?.count || 0) >= MAX_PENDING_ORDERS) {
        throw Object.assign(new Error('Too many unpaid batches are waiting. Please try again later.'), {
          status: 429,
        });
      }
      const { fields, pages } = assertBatchLimits({
        pages: req.body?.pages,
        fields: req.body?.fields?.length ? req.body.fields : DEFAULT_FIELDS,
        hints: req.body?.hints,
      });
      const orderId = randomId('ord_');
      const accessToken = randomToken();
      const now = new Date().toISOString();
      await db.run(
        `INSERT INTO orders (
          id, access_token_hash, status, fields_json, regions_json, hints, page_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          sha256(accessToken),
          'pending',
          JSON.stringify(fields),
          JSON.stringify(req.body?.regions || []),
          String(req.body?.hints || '').slice(0, 500),
          pages.length,
          now,
        ],
      );
      for (const page of pages) {
        await db.run(
          `INSERT INTO order_pages (order_id, page_index, display_name, mime_type, image_b64)
           VALUES (?, ?, ?, ?, ?)`,
          [orderId, page.pageIndex, page.displayName, page.mimeType, page.imageBase64],
        );
      }
      res.json({
        orderId,
        accessToken,
        preview: buildSamplePreview(fields, pages),
        privacyNotice: PRIVACY_NOTICE,
      });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.get('/api/orders/:id', async (req, res) => {
    try {
      const order = await loadOrder(db, req.params.id);
      requireAccess(order, req.query.token);
      const pages = await loadPages(db, order.id);
      const extraction = parseExtraction(order);
      res.json({
        orderId: order.id,
        status: order.status,
        fields: JSON.parse(order.fields_json),
        pageCount: order.page_count,
        pages: pages.map((page) => ({ pageIndex: page.page_index, displayName: page.display_name })),
        extraction,
        error: order.error,
        filesDeleted: Boolean(order.files_deleted_at),
        refundCopy: REFUND_COPY,
      });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.post('/api/checkout', rateLimit('checkout', RATE_LIMITS.checkout), async (req, res) => {
    try {
      const order = await loadOrder(db, req.body?.orderId);
      requireAccess(order, req.body?.accessToken);
      if (order.status === 'refunded') {
        throw Object.assign(new Error('This order was refunded.'), { status: 410 });
      }
      if (['paid', 'extracting', 'delivered', 'failed'].includes(order.status)) {
        res.json({ alreadyPaid: true, orderId: order.id });
        return;
      }

      const baseUrl = requestBaseUrl(req);
      if (!stripeClient) {
        if (!demoModeAllowed()) {
          throw Object.assign(new Error('Payments are not configured yet.'), { status: 503 });
        }
        const sessionId = `cs_demo_${order.id}`;
        await db.run('UPDATE orders SET status = ?, stripe_session_id = ? WHERE id = ?', [
          'checkout',
          sessionId,
          order.id,
        ]);
        res.json({
          url: `${baseUrl}/success?session_id=${encodeURIComponent(sessionId)}&demo=1`,
          demo: true,
        });
        return;
      }

      const session = await createCheckoutSession({ stripe: stripeClient, orderId: order.id, baseUrl });
      await db.run('UPDATE orders SET status = ?, stripe_session_id = ? WHERE id = ?', [
        'checkout',
        session.id,
        order.id,
      ]);
      res.json({ url: session.url, sessionId: session.id });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.get('/api/success', rateLimit('success', RATE_LIMITS.success), async (req, res) => {
    try {
      const sessionId = String(req.query.session_id || '');
      if (!sessionId) {
        throw Object.assign(new Error('Missing checkout session.'), { status: 400 });
      }

      let order = await db.get('SELECT * FROM orders WHERE stripe_session_id = ?', [sessionId]);
      let session;

      if (sessionId.startsWith('cs_demo_')) {
        if (!demoModeAllowed()) {
          throw Object.assign(new Error('Demo checkout is disabled.'), { status: 403 });
        }
        if (!order) {
          throw Object.assign(new Error('Order not found.'), { status: 404 });
        }
        session = {
          id: sessionId,
          payment_status: 'paid',
          amount_total: 900,
          currency: 'usd',
          metadata: { orderId: order.id },
        };
      } else {
        if (!stripeClient) {
          throw Object.assign(new Error('Payments are not configured yet.'), { status: 503 });
        }
        session = await stripeClient.checkout.sessions.retrieve(sessionId);
        const orderId = session.metadata?.orderId;
        order = orderId ? await loadOrder(db, orderId) : order;
        if (!order) {
          throw Object.assign(new Error('Order not found.'), { status: 404 });
        }
        assertPaidSession(session, order.id);
      }

      order = await markPaid(db, order, session);
      const result = await fulfillOrder({
        db,
        gemini: geminiClient,
        orderId: order.id,
        downloadSecret,
        baseUrl: requestBaseUrl(req),
      });
      const deliveryToken = createDeliveryToken(downloadSecret, order.id);
      await db.run('UPDATE orders SET delivery_token_hash = ? WHERE id = ?', [
        sha256(deliveryToken),
        order.id,
      ]);
      res.json({
        orderId: order.id,
        status: result.order.status,
        fields: JSON.parse(result.order.fields_json),
        extraction: result.extraction,
        reused: result.reused,
        filesDeleted: true,
        deliveryToken,
        refundCopy: REFUND_COPY,
        demo: sessionId.startsWith('cs_demo_') || !geminiClient.enabled,
      });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.post('/api/orders/:id/retry', rateLimit('retry', RATE_LIMITS.retry), async (req, res) => {
    try {
      const order = await loadOrder(db, req.params.id);
      if (req.body?.deliveryToken) {
        requireDelivery(order, req.body.deliveryToken);
      } else {
        requireAccess(order, req.body?.accessToken);
      }
      if (!['paid', 'failed', 'extracting', 'delivered'].includes(order.status)) {
        throw Object.assign(new Error('Payment is required before extraction.'), { status: 402 });
      }
      if (order.status === 'delivered' && parseExtraction(order)) {
        res.json({
          orderId: order.id,
          status: order.status,
          fields: JSON.parse(order.fields_json),
          extraction: parseExtraction(order),
          reused: true,
        });
        return;
      }
      const result = await fulfillOrder({
        db,
        gemini: geminiClient,
        orderId: order.id,
        downloadSecret,
        baseUrl: requestBaseUrl(req),
      });
      res.json({
        orderId: order.id,
        status: result.order.status,
        fields: JSON.parse(result.order.fields_json),
        extraction: result.extraction,
        reused: result.reused,
      });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.patch('/api/orders/:id/results', async (req, res) => {
    try {
      const order = await loadOrder(db, req.params.id);
      if (order?.status === 'refunded') {
        throw Object.assign(new Error('This order was refunded.'), { status: 410 });
      }
      if (req.body?.deliveryToken) {
        requireDelivery(order, req.body.deliveryToken);
      } else {
        requireAccess(order, req.body?.accessToken);
      }
      if (order.status !== 'delivered') {
        throw Object.assign(new Error('Results are not ready yet.'), { status: 409 });
      }
      const fields = JSON.parse(order.fields_json);
      const incoming = Array.isArray(req.body?.extraction) ? req.body.extraction : [];
      const sanitized = incoming.map((row, index) => {
        const values = {};
        for (const field of fields) {
          values[field] = row?.values?.[field] == null ? '' : String(row.values[field]).slice(0, 2000);
        }
        return {
          pageIndex: index,
          displayName: String(row?.displayName || `Page ${index + 1}`).slice(0, 180),
          values,
        };
      });
      await db.run('UPDATE orders SET extraction_json = ? WHERE id = ?', [JSON.stringify(sanitized), order.id]);
      res.json({ ok: true, extraction: sanitized });
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.get('/api/orders/:id/csv', async (req, res) => {
    try {
      const order = await loadOrder(db, req.params.id);
      if (req.query.delivery_token) {
        requireDelivery(order, req.query.delivery_token);
      } else {
        requireAccess(order, req.query.token);
      }
      if (order.status === 'refunded') {
        throw Object.assign(new Error('This order was refunded.'), { status: 410 });
      }
      const extraction = parseExtraction(order);
      if (!extraction) {
        throw Object.assign(new Error('CSV is not ready yet.'), { status: 409 });
      }
      const csv = extractionCsv(order, extraction);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="scanflow_${order.id}.csv"`);
      res.send(csv);
    } catch (error) {
      jsonError(res, error);
    }
  });

  app.get('/api/download', async (req, res) => {
    try {
      const parsed = verifyDownloadToken(downloadSecret, String(req.query.token || ''));
      if (!parsed) {
        throw Object.assign(new Error('This download link is invalid or expired.'), { status: 403 });
      }
      const order = await loadOrder(db, parsed.orderId);
      if (!order || order.status === 'refunded') {
        throw Object.assign(new Error('This download is no longer available.'), { status: 410 });
      }
      const extraction = parseExtraction(order);
      if (!extraction) {
        throw Object.assign(new Error('CSV is not ready yet.'), { status: 409 });
      }
      const csv = extractionCsv(order, extraction);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="scanflow_${order.id}.csv"`);
      res.send(csv);
    } catch (error) {
      jsonError(res, error);
    }
  });

  if (serveClient) {
    const dist = path.join(root, '..', 'dist');
    if (existsSync(dist)) {
      app.use(express.static(dist));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) return next();
        res.sendFile(path.join(dist, 'index.html'));
      });
    }
  }

  app.use((error, _req, res, _next) => {
    jsonError(res, error);
  });

  return app;
}
