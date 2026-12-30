import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIVACY_NOTICE, REFUND_COPY } from '../server/config.js';

const root = path.dirname(fileURLToPath(import.meta.url));

test('upload screen copy includes the required privacy notice', () => {
  const app = readFileSync(path.join(root, '..', 'client', 'App.jsx'), 'utf8');
  assert.match(app, new RegExp(PRIVACY_NOTICE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('refund copy matches the required digital-download language', () => {
  assert.equal(
    REFUND_COPY,
    "Digital downloads are non-refundable once delivered, except in cases of technical error or duplicate charge—email gwen@evecount.com and we'll make it right.",
  );
});
