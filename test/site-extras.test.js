'use strict';
// Site-configurable extras (graded FedEx, position bonus, OoM average tie-break, 40+ high cut, grade winner cut,
// end-of-season cuts, extra hall-of-fame badges, per-site copy, hero colours, non-playing accounts).
// Uses a test site config (test/fixtures/night-site); every extra is off for the demo/starter sites.
const path = require('path');
process.env.SITE_DIR = path.join(__dirname, 'fixtures', 'night-site');
const test = require('node:test');
const assert = require('node:assert');
const { miniSociety, addEvent, startApp, Client } = require('./helpers');
const { setSetting } = require('../src/db');
const users = require('../src/lib/users');
const { saveResults } = require('../src/lib/results');
const site = require('../src/site').load();

function society(indexes = [10, 15, 20, 25]) {
  const s = miniSociety(indexes);
  setSetting(s.db, 'handicap_mode', 'society');
  setSetting(s.db, 'society_hcp', require('../src/site').toSettings(site).society_hcp);
  setSetting(s.db, 'oom_default_scheme', require('../src/site').toSettings(site).oom_default_scheme);
  return s;
}
const fedexOf = (db, ev) => new Map(db.prepare("SELECT user_id, value FROM comp_scores WHERE comp='fedex' AND event_id=?").all(ev).map((r) => [r.user_id, r.value]));

test('graded FedEx: auto-filled from positions by event grade; ties split', () => {
  const { db, season, course, ids } = society();
  const ev = addEvent(db, { season, course, hcp: 0 });
  db.prepare("UPDATE events SET fedex_grade='major', counts_fedex=1 WHERE id=?").run(ev);
  saveResults(db, ev, [{ user_id: ids[0], stableford: 40 }, { user_id: ids[1], stableford: 35 }, { user_id: ids[2], stableford: 35 }, { user_id: ids[3], stableford: 20 }]);
  const f = fedexOf(db, ev);
  assert.strictEqual(f.get(ids[0]), 600);
  assert.strictEqual(f.get(ids[1]), Math.round((330 + 210) / 2));
  assert.strictEqual(f.get(ids[2]), 270);
  assert.strictEqual(f.get(ids[3]), 150);
  // auto: false leaves imported values alone
  saveResults(db, ev, [{ user_id: ids[0], stableford: 41 }], { auto: false });
});

test('position bonus only at configured grades (Tour Championship +10..+1)', () => {
  const { db, season, course, ids } = society();
  const tc = addEvent(db, { season, course, hcp: 0, date: '2026-06-01' });
  const nm = addEvent(db, { season, course, hcp: 0, date: '2026-05-01' });
  db.prepare("UPDATE events SET fedex_grade='tc' WHERE id=?").run(tc);
  saveResults(db, tc, [{ user_id: ids[0], stableford: 38 }, { user_id: ids[1], stableford: 30 }]);
  saveResults(db, nm, [{ user_id: ids[0], stableford: 38 }, { user_id: ids[1], stableford: 30 }]);
  const b = (ev, u) => db.prepare('SELECT bonus, points FROM results WHERE event_id=? AND user_id=?').get(ev, u);
  assert.deepStrictEqual(b(tc, ids[0]), { bonus: 10, points: 48 });
  assert.deepStrictEqual(b(tc, ids[1]), { bonus: 9, points: 39 });
  assert.strictEqual(b(nm, ids[0]).bonus, 0);
  assert.strictEqual(fedexOf(db, tc).get(ids[0]), 800);
});

test('OoM ties on total go to the higher average over all rounds', () => {
  const { db, season, course, ids } = society();
  const e = [1, 2, 3].map((i) => addEvent(db, { season, course, hcp: 0, date: `2026-0${i + 1}-01` }));
  // best 2: both total 70; player 1 average (35+35+20)/3, player 2 (35+35+30)/3
  saveResults(db, e[0], [{ user_id: ids[0], stableford: 35 }, { user_id: ids[1], stableford: 35 }]);
  saveResults(db, e[1], [{ user_id: ids[0], stableford: 35 }, { user_id: ids[1], stableford: 35 }]);
  saveResults(db, e[2], [{ user_id: ids[0], stableford: 20 }, { user_id: ids[1], stableford: 30 }]);
  const t = require('../src/lib/standings').orderOfMerit(db, season);
  assert.strictEqual(t[0].user_id, ids[1]);
  assert.strictEqual(t[0].rank, 1); assert.strictEqual(t[1].rank, 2);
});

test('40+ cut is bigger above the configured handicap; major winner cut by grade', () => {
  const Soc = require('../src/lib/society');
  const cfg = Soc.parseSocietyHcp(require('../src/site').toSettings(site).society_hcp);
  assert.strictEqual(Soc.societyAdjustment(10, 41, { cfg }).parts.some((p) => p === '40+ pts −1'), true);
  assert.strictEqual(Soc.societyAdjustment(20, 41, { cfg }).parts.some((p) => p === '40+ pts −2'), true);
  const { db, season, course, ids } = society([20, 20]);
  const ev = addEvent(db, { season, course, hcp: 1 });
  db.prepare("UPDATE events SET fedex_grade='major' WHERE id=?").run(ev);
  saveResults(db, ev, [{ user_id: ids[0], stableford: 36 }, { user_id: ids[1], stableford: 30 }]);
  assert.strictEqual(db.prepare('SELECT handicap_index FROM users WHERE id=?').get(ids[0]).handicap_index, 18.5);
});

test('end-of-season cuts: once per season, undoable; FedEx leader added to the roll of honour', () => {
  const { db, season, course, ids } = society([20, 20]);
  db.prepare("DELETE FROM honour_categories WHERE kind='oom'").run();
  for (const [n, k] of [['Order of Merit', 'oom'], ['FedEx Cup', 'other']]) if (!db.prepare('SELECT 1 FROM honour_categories WHERE name=?').get(n)) db.prepare('INSERT INTO honour_categories(name,kind,sort) VALUES (?,?,99)').run(n, k);
  const ev = addEvent(db, { season, course, hcp: 0 });
  saveResults(db, ev, [{ user_id: ids[0], stableford: 36 }, { user_id: ids[1], stableford: 30 }]);
  db.prepare("UPDATE seasons SET status='closed' WHERE id=?").run(season);
  require('../src/lib/engine').recomputeAll(db);
  const hon = db.prepare('SELECT hc.name, h.user_id FROM honours h JOIN honour_categories hc ON hc.id=h.category_id WHERE h.season_id=?').all(season);
  assert.ok(hon.some((h) => h.name === 'FedEx Cup' && h.user_id === ids[0]));
  const SE = require('../src/lib/season-end');
  const r = SE.applyCuts(db, site, season, { today: '2026-12-31' });
  assert.strictEqual(r.rows.length, 1);
  assert.strictEqual(db.prepare('SELECT handicap_index FROM users WHERE id=?').get(ids[0]).handicap_index, 17);
  assert.strictEqual(SE.applyCuts(db, site, season, { today: '2026-12-31' }).already, true);
  SE.undoCuts(db, season);
  assert.strictEqual(db.prepare('SELECT handicap_index FROM users WHERE id=?').get(ids[0]).handicap_index, 20);
});

test('pages: copy overrides, graded FedEx table, extra badge, hero colours, non-playing admin hidden, add player without login', async () => {
  const { db, season, course, ids } = society();
  const admin = users.createUser(db, { name: 'Site Admin', email: 'admin@t.example', passwordHash: users.hashPassword('password-123'), role: 'admin', index: null });
  db.prepare('UPDATE users SET plays=0 WHERE id=?').run(admin);
  const cat = db.prepare("INSERT INTO honour_categories(name,kind,sort) VALUES ('Remembrance Cup','event',50)").run().lastInsertRowid;
  db.prepare("INSERT INTO honours(category_id,year,user_id,source) VALUES (?,2026,?,'manual')").run(cat, ids[2]);
  const ev = addEvent(db, { season, course, hcp: 0 });
  saveResults(db, ev, [{ user_id: ids[0], stableford: 36 }]);
  const app = await startApp(db, { adminLoginOnly: false });
  try {
    const c = new Client(app.base);
    let r = await c.get('/fedex');
    assert.match(r.text_, /Graded points for the test society\./);
    assert.match(r.text_, /Tour Championship/);
    assert.doesNotMatch(r.text_, /1st 10, 2nd 9/);
    assert.match(r.text_, /%23112233/); // hero squiggles recoloured
    r = await c.get('/competitions'); assert.match(r.text_, /Best 2 stableford scores count\. Ties: best average\./);
    r = await c.get('/hall-of-fame'); assert.match(r.text_, /Remembrance Cups/);
    r = await c.get('/handicaps'); assert.doesNotMatch(r.text_, /Site Admin/);
    r = await c.get('/players'); assert.doesNotMatch(r.text_, /Site Admin/);
    await c.login('admin@t.example');
    r = await c.post('/admin/members', { name: 'New Golfer', email: '', password: '', index: '18.4', role: 'member', plays_form: '1', plays: '1' });
    assert.strictEqual(r.status, 302);
    const u = db.prepare("SELECT * FROM users WHERE name='New Golfer'").get();
    assert.ok(u && u.password_hash == null && /@members\.invalid$/.test(u.email) && u.plays === 1);
    r = await c.post('/admin/members', { name: 'Bad Captain', email: '', password: '', role: 'captain' });
    assert.strictEqual(r.status, 422);
    r = await c.get('/admin/events/new'); assert.match(r.text_, /name="fedex_grade"/);
  } finally { await app.close(); }
});
