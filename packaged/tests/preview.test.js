import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSamplePreview } from '../server/preview.js';
import { jsonFetch, samplePages, withServer } from './helpers.js';

test('sample preview is deterministic and labeled as unpaid sample data', () => {
  const preview = buildSamplePreview(['Date', 'Vendor', 'Invoice #', 'Total', 'Tax'], samplePages(2));
  assert.equal(preview.kind, 'sample');
  assert.match(preview.notice, /Sample preview only/);
  assert.equal(preview.rows.length, 2);
  assert.equal(preview.rows[0].values.Vendor, 'Northwind Office Supply');
  assert.equal(preview.rows[1].values['Invoice #'], 'INV-10483');
});

test('preview endpoint does not call Gemini', async () => {
  const ctx = await withServer();
  try {
    const { response, data } = await jsonFetch(`${ctx.baseUrl}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: ['Date', 'Vendor', 'Total'],
        pages: samplePages(2),
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(data.kind, 'sample');
    assert.equal(ctx.geminiCalls.length, 0);
  } finally {
    await ctx.close();
  }
});
