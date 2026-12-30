import { extractionToCsv } from './csv.js';
import { MAX_EXTRACTION_ATTEMPTS } from './config.js';
import { sendDeliveryEmail } from './email.js';
import { createDownloadToken } from './tokens.js';

const inflight = new Map();

export async function loadOrder(db, orderId) {
  return db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
}

export async function loadPages(db, orderId, { includeImages = false } = {}) {
  const columns = includeImages
    ? 'page_index, display_name, mime_type, image_b64'
    : 'page_index, display_name, mime_type';
  return db.all(`SELECT ${columns} FROM order_pages WHERE order_id = ? ORDER BY page_index ASC`, [orderId]);
}

export function parseExtraction(order) {
  if (!order?.extraction_json) return null;
  try {
    return JSON.parse(order.extraction_json);
  } catch {
    return null;
  }
}

export async function deleteOrderFiles(db, orderId) {
  await db.run('UPDATE order_pages SET image_b64 = NULL WHERE order_id = ?', [orderId]);
  await db.run('UPDATE orders SET files_deleted_at = ? WHERE id = ?', [new Date().toISOString(), orderId]);
}

export async function markPaid(db, order, session) {
  if (order.status === 'refunded') return order;
  if (order.status === 'pending' || order.status === 'checkout') {
    await db.run(
      `UPDATE orders
       SET status = ?, paid_at = ?, stripe_session_id = ?, stripe_payment_intent = ?, customer_email = ?
       WHERE id = ?`,
      [
        'paid',
        new Date().toISOString(),
        session.id || order.stripe_session_id,
        typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
        session.customer_details?.email || session.customer_email || order.customer_email || null,
        order.id,
      ],
    );
  } else if (!order.stripe_session_id && session.id) {
    await db.run('UPDATE orders SET stripe_session_id = ? WHERE id = ?', [session.id, order.id]);
  }
  return loadOrder(db, order.id);
}

export async function fulfillOrder({ db, gemini, orderId, downloadSecret, baseUrl }) {
  if (inflight.has(orderId)) {
    return inflight.get(orderId);
  }
  const work = fulfillOnce({ db, gemini, orderId, downloadSecret, baseUrl }).finally(() => {
    inflight.delete(orderId);
  });
  inflight.set(orderId, work);
  return work;
}

async function fulfillOnce({ db, gemini, orderId, downloadSecret, baseUrl }) {
  let order = await loadOrder(db, orderId);
  if (!order) {
    throw Object.assign(new Error('Order not found.'), { status: 404 });
  }
  if (order.status === 'refunded') {
    throw Object.assign(new Error('This order was refunded and is no longer available.'), { status: 410 });
  }
  if (!['paid', 'extracting', 'failed', 'delivered'].includes(order.status)) {
    throw Object.assign(new Error('This order has not been paid.'), { status: 402 });
  }

  const existing = parseExtraction(order);
  if (existing && order.status === 'delivered') {
    return { order, extraction: existing, reused: true };
  }

  const attempts = Number(order.retry_count || 0);
  if (attempts >= MAX_EXTRACTION_ATTEMPTS) {
    throw Object.assign(new Error('Extraction retry limit reached. Email gwen@evecount.com for help.'), {
      status: 429,
    });
  }

  await db.run('UPDATE orders SET status = ?, error = NULL, retry_count = ? WHERE id = ?', [
    'extracting',
    attempts + 1,
    orderId,
  ]);
  const fields = JSON.parse(order.fields_json);
  const regions = order.regions_json ? JSON.parse(order.regions_json) : [];
  const pages = await loadPages(db, orderId, { includeImages: true });

  if (!pages.length || pages.every((page) => !page.image_b64)) {
    if (existing) {
      await db.run('UPDATE orders SET status = ? WHERE id = ?', ['delivered', orderId]);
      return { order: await loadOrder(db, orderId), extraction: existing, reused: true };
    }
    throw Object.assign(new Error('Uploaded files are no longer available for this order.'), { status: 410 });
  }

  try {
    const extraction = [];
    for (const page of pages) {
      const values = await gemini.extractPage({
        imageBase64: page.image_b64,
        mimeType: page.mime_type,
        fields,
        regions,
        hints: order.hints || '',
        displayName: page.display_name,
        pageIndex: page.page_index,
      });
      extraction.push({
        pageIndex: page.page_index,
        displayName: page.display_name,
        values,
      });
    }

    const deliveredAt = new Date().toISOString();
    await db.run(
      'UPDATE orders SET status = ?, extraction_json = ?, delivered_at = ?, error = NULL WHERE id = ?',
      ['delivered', JSON.stringify(extraction), deliveredAt, orderId],
    );
    await deleteOrderFiles(db, orderId);

    order = await loadOrder(db, orderId);
    if (order.customer_email && downloadSecret && baseUrl) {
      const token = createDownloadToken(downloadSecret, orderId, Date.now() + 7 * 24 * 60 * 60 * 1000);
      await sendDeliveryEmail({
        to: order.customer_email,
        orderId,
        downloadUrl: `${baseUrl}/api/download?token=${encodeURIComponent(token)}`,
      }).catch(() => undefined);
    }

    return { order, extraction, reused: false };
  } catch (error) {
    await db.run('UPDATE orders SET status = ?, error = ? WHERE id = ?', [
      'failed',
      'Extraction failed. You can retry without paying again.',
      orderId,
    ]);
    throw Object.assign(new Error('Extraction failed. You can retry without paying again.'), {
      status: 502,
      cause: error,
    });
  }
}

export async function revokeOrder(db, orderId) {
  await db.run(
    'UPDATE orders SET status = ?, extraction_json = NULL, error = ? WHERE id = ?',
    ['refunded', 'This order was refunded.', orderId],
  );
  await deleteOrderFiles(db, orderId);
}

export function extractionCsv(order, extraction) {
  const fields = JSON.parse(order.fields_json);
  return extractionToCsv(fields, extraction);
}
