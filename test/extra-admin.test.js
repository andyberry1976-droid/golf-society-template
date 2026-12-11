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

test('extra admin by username on an existing member: admin role, username login keeps admin powers, stays playing', async () => {
  const { startApp, Client } = require('./helpers');
  const db = D.open(':memory:');
  const ben = users.createUser(db, { name: 'Player A', email: 'player.a@members.invalid', index: 8 });
  const cfg = load({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32), ADMIN_EMAIL: 'main.admin@example.test', ADMIN_PASSWORD: 'main-password-123',
    EXTRA_ADMIN_EMAIL: 'test.admin@example.test', EXTRA_ADMIN_PASSWORD: 'extra-password-123',
    EXTRA_ADMIN_2_USERNAME: 'player.a-admin', EXTRA_ADMIN_2_PASSWORD: 'member-admin-pass-1', EXTRA_ADMIN_2_MEMBER: 'Player A', EXTRA_ADMIN_2_PLAYS: '1' });
  ensureAdmin(db, cfg);
  ensureAdmin(db, cfg);
  const rows = db.prepare("SELECT * FROM users WHERE name='Player A'").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, ben); assert.equal(rows[0].role, 'admin'); assert.equal(rows[0].username, 'player.a-admin'); assert.equal(rows[0].plays, 1);
  assert.ok(users.checkPassword('member-admin-pass-1', rows[0].password_hash));
  assert.equal(db.prepare("SELECT plays FROM users WHERE email='test.admin@example.test'").get().plays, 0);
  assert.deepEqual(cfg.staffUsernames, ['player.a-admin']);
  const app = await startApp(db, { adminLoginOnly: false, ...cfg });
  try {
    const c = new Client(app.base);
    const t = await c.csrf();
    const r = await c.req('POST', '/login', { form: { _csrf: t, email: 'player.a-admin', password: 'member-admin-pass-1' } });
    assert.equal(r.status, 302);
    assert.equal((await c.get('/admin')).status, 200);
    assert.equal((await c.get('/admin/members')).status, 200);
  } finally { await app.close(); }
});

test('a member username login is still a plain member session', async () => {
  const { startApp, Client } = require('./helpers');
  const db = D.open(':memory:');
  const m = users.createUser(db, { name: 'Player B', email: 'player.b@members.invalid', index: 12, role: 'admin' });
  db.prepare("UPDATE users SET username='player1', password_hash=? WHERE id=?").run(users.hashPassword('player-password-1'), m);
  const cfg = load({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(32) });
  ensureAdmin(db, cfg);
  const app = await startApp(db, { adminLoginOnly: false, ...cfg });
  try {
    const c = new Client(app.base);
    const t = await c.csrf();
    await c.req('POST', '/login', { form: { _csrf: t, email: 'player1', password: 'player-password-1' } });
    assert.equal((await c.get('/admin')).status, 403);
  } finally { await app.close(); }
});
