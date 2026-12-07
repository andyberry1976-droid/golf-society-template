'use strict';
// Optional extra admin logins (EXTRA_ADMIN_EMAIL / EXTRA_ADMIN_PASSWORD / EXTRA_ADMIN_NAME): created on start when missing.
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./helpers') && {};
const D = require('../src/db');
const { load } = require('../src/config');
const { ensureAdmin } = require('../src/server');
const users = require('../src/lib/users');

test('extra admin is created when missing, non-playing, can log in, and is not duplicated', () => {
  const db = D.open(':memory:');
  const cfg = load({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32), ADMIN_EMAIL: 'main.admin@example.test', ADMIN_PASSWORD: 'main-password-123',
    EXTRA_ADMIN_EMAIL: 'test.admin@example.test', EXTRA_ADMIN_PASSWORD: 'extra-password-123', EXTRA_ADMIN_NAME: 'Test Admin' });
  ensureAdmin(db, cfg);
  ensureAdmin(db, cfg); // restart
  const rows = db.prepare("SELECT name, role, plays, password_hash FROM users WHERE email='test.admin@example.test'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, 'admin'); assert.equal(rows[0].plays, 0);
  assert.ok(users.checkPassword('extra-password-123', rows[0].password_hash));
});

test('no extra admin without the env vars; weak password is skipped', () => {
  const db = D.open(':memory:');
  ensureAdmin(db, load({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32) }));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get().n, 0);
  const db2 = D.open(':memory:');
  const orig = console.error; let logged = ''; console.error = (m) => { logged += m; };
  try { ensureAdmin(db2, load({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32), EXTRA_ADMIN_EMAIL: 'weak@example.test', EXTRA_ADMIN_PASSWORD: 'short' })); } finally { console.error = orig; }
  assert.equal(db2.prepare("SELECT COUNT(*) n FROM users WHERE email='weak@example.test'").get().n, 0);
  assert.match(logged, /EXTRA_ADMIN_PASSWORD/); assert.doesNotMatch(logged, /\bshort\b/);
});
