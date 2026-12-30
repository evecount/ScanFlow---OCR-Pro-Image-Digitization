import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvField, extractionToCsv, toCsv } from '../server/csv.js';

test('CSV escaping wraps commas, quotes, and newlines', () => {
  assert.equal(escapeCsvField('plain'), 'plain');
  assert.equal(escapeCsvField('Acme, Inc.'), '"Acme, Inc."');
  assert.equal(escapeCsvField('He said "paid"'), '"He said ""paid"""');
  assert.equal(escapeCsvField('line1\nline2'), '"line1\nline2"');
});

test('CSV output includes headers and escaped row values', () => {
  const csv = toCsv(['Vendor', 'Total'], [{ Vendor: 'Acme, Inc.', Total: '12.00' }]);
  assert.equal(csv, 'Vendor,Total\r\n"Acme, Inc.",12.00\r\n');
});

test('extraction CSV uses page names and field order', () => {
  const csv = extractionToCsv(
    ['Date', 'Vendor'],
    [{ displayName: 'page-1', values: { Date: '2026-03-12', Vendor: 'Northwind' } }],
  );
  assert.match(csv, /^Page,Date,Vendor\r\n/);
  assert.match(csv, /page-1,2026-03-12,Northwind/);
});
