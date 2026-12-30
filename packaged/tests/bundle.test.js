import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const packaged = path.join(root, '..');

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

test('client bundle never contains API keys or server secrets', () => {
  const build = spawnSync('npx', ['vite', 'build'], {
    cwd: packaged,
    encoding: 'utf8',
    env: {
      ...process.env,
      GEMINI_API_KEY: 'AIzaSyTestLeakKey1234567890',
      AI_API_KEY: 'AIzaSyTestLeakKey1234567890',
      STRIPE_SECRET_KEY: 'sk_live_should_never_leak',
      DOWNLOAD_TOKEN_SECRET: 'download-secret-should-never-leak',
    },
  });
  assert.equal(build.status, 0, build.stderr || build.stdout);

  const dist = path.join(packaged, 'dist');
  const files = walk(dist).filter((file) => /\.(js|css|html|map)$/.test(file));
  assert.ok(files.length > 0);
  const haystack = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  for (const secret of [
    'AIzaSyTestLeakKey1234567890',
    'sk_live_should_never_leak',
    'download-secret-should-never-leak',
    'GEMINI_API_KEY',
    'STRIPE_SECRET_KEY',
    'process.env.API_KEY',
  ]) {
    assert.equal(haystack.includes(secret), false, `bundle leaked ${secret}`);
  }
});

test('client source never inlines vision or Stripe secrets', () => {
  const clientDir = path.join(packaged, 'client');
  const files = walk(clientDir);
  const haystack = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.equal(haystack.includes('GEMINI_API_KEY'), false);
  assert.equal(haystack.includes('STRIPE_SECRET_KEY'), false);
  assert.equal(/AIza[0-9A-Za-z_-]{10,}/.test(haystack), false);
});
