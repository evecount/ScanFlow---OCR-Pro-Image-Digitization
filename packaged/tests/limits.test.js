import test from 'node:test';
import assert from 'node:assert/strict';
import { assertBatchLimits } from '../server/limits.js';
import { samplePages } from './helpers.js';

test('page cap rejects batches over 25 pages', () => {
  assert.throws(
    () => assertBatchLimits({ pages: samplePages(26), fields: ['Date'], hints: '' }),
    /at most 25 pages/,
  );
});

test('page cap accepts 25 pages', () => {
  const result = assertBatchLimits({ pages: samplePages(25), fields: ['Date', 'Total'], hints: '' });
  assert.equal(result.pages.length, 25);
});

test('rejects empty batches and empty field names', () => {
  assert.throws(() => assertBatchLimits({ pages: [], fields: ['Date'] }), /at least one page/);
  assert.throws(() => assertBatchLimits({ pages: samplePages(1), fields: [''] }), /empty/);
});
