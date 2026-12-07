'use strict';
// PG_TABLE_PREFIX: several sites can share one Postgres database. No database needed for these checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PgStore, MIGRATIONS, migrations, tablePrefix, tableNames } = require('../src/lib/pgstore');

test('default table names are unchanged', () => {
  assert.deepEqual(tableNames(''), { snapshots: 'app_snapshots', meta: 'app_meta' });
  assert.deepEqual(MIGRATIONS, migrations(''));
  assert.match(MIGRATIONS[0], /CREATE TABLE IF NOT EXISTS app_snapshots \(/);
  assert.match(MIGRATIONS[1], /app_snapshots_created ON app_snapshots\(/);
  assert.match(MIGRATIONS[2], /CREATE TABLE IF NOT EXISTS app_meta \(/);
  assert.equal(tablePrefix(undefined), '');
  assert.equal(tablePrefix(''), '');
});

test('a prefix renames every table the store touches', async () => {
  assert.equal(tablePrefix('Club_'), 'club_');
  assert.throws(() => tablePrefix('bad-name;'), /PG_TABLE_PREFIX/);
  assert.throws(() => tablePrefix('1abc'), /PG_TABLE_PREFIX/);
  const seen = [];
  const fake = { query: async (sql) => { seen.push(sql); return { rows: [] }; }, connect: async () => ({ query: async (sql) => { seen.push(sql); return { rows: [] }; }, release() {} }), end: async () => {}, on() {} };
  for (const [prefix, snaps, meta] of [['club_', 'club_app_snapshots', 'club_app_meta'], ['', 'app_snapshots', 'app_meta']]) {
    seen.length = 0;
    const s = new PgStore('postgres://u:p@127.0.0.1:1/x', { prefix });
    await s.pool.end().catch(() => {}); s.pool = fake;
    await s.migrate(); await s.load(); await s.save(Buffer.from('x')); await s.metaGet('writer'); await s.metaSet('k', 1);
    await s.beat('me'); await s.list(); await s.get(1);
    const all = seen.join('\n');
    for (const sql of seen.filter((q) => /app_/.test(q))) assert.ok(sql.includes(snaps) || sql.includes(meta), sql);
    if (prefix) assert.doesNotMatch(all.replace(new RegExp(prefix + 'app_', 'g'), ''), /app_(snapshots|meta)/);
  }
});
