'use strict';
process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setSetting, getSettings } = require('../src/db');
const users = require('../src/lib/users');
const FL = require('../src/lib/fantasy');
const FA = require('../src/lib/fantasy-admin');
const Chip = require('../src/lib/fantasy-chip');
const { saveResults, parseRow } = require('../src/lib/results');
const { miniSociety, addEvent, startApp, Client, seedDemoPlusEvents } = require('./helpers');

function monthlyFixture() {
  const { db, season, course, ids } = miniSociety([10, 12, 14, 16, 18]);
  const res = (ev, uid, pos, stb = 30) => db.prepare('INSERT INTO results(event_id,user_id,stableford_in,stableford,position) VALUES (?,?,?,?,?)').run(ev, uid, stb, stb, pos);
  const a = addEvent(db, { season, course, title: 'March Medal', date: '2026-03-14', status: 'completed' });
  res(a, ids[0], 1, 38); res(a, ids[1], 2); res(a, ids[2], 3); res(a, ids[3], 4);
  db.prepare("INSERT INTO comp_scores(comp,event_id,user_id,value) VALUES ('birdie',?,?,2)").run(a, ids[1]);
  const b = addEvent(db, { season, course, title: 'Summer Tour', date: '2026-06-30', status: 'completed' });
  db.prepare("UPDATE events SET end_date='2026-07-01' WHERE id=?").run(b);
  res(b, ids[1], 1); res(b, ids[2], 2); res(b, ids[3], 2); res(b, ids[0], 4);
  addEvent(db, { season, course, title: 'Future', date: '2026-09-01', status: 'scheduled' });
  const base = { players: ids.map((id, i) => ({ user_id: id, name: `Player ${i + 1}`, price: 5 })) };
  const names = base.players.map((p) => p.name);
  assert.ok(FA.addTeam(db, 2026, { manager_name: 'Gaz', team_name: 'Gaz Lads', picks: names, captain: 'Player 2' }, base, FL.RULES).ok);
  assert.ok(FA.addTeam(db, 2026, { manager_name: 'Manager Two', team_name: 'Second Squad', picks: names, captain: 'Player 1' }, base, FL.RULES).ok);
  return { db, a, b, ids };
}

test('eventPoints: a hole in one adds +25 on top of the usual points, and two aces add +50', () => {
  const { db, season, course, ids } = miniSociety([10, 12, 14]);
  const ev = addEvent(db, { season, course, title: 'Ace Day', date: '2026-04-01', status: 'completed' });
  db.prepare('INSERT INTO results(event_id,user_id,stableford_in,stableford,position,aces) VALUES (?,?,?,?,?,?)').run(ev, ids[0], 38, 38, 1, 1);
  db.prepare('INSERT INTO results(event_id,user_id,stableford_in,stableford,position,aces) VALUES (?,?,?,?,?,?)').run(ev, ids[1], 30, 30, 2, 2);
  db.prepare('INSERT INTO results(event_id,user_id,stableford_in,stableford,position) VALUES (?,?,?,?,?)').run(ev, ids[2], 28, 28, 3);
  const pts = FL.eventPoints(db, ev);
  assert.equal(pts.get(ids[0]), 56);
  assert.equal(pts.get(ids[1]), 71);
  assert.equal(pts.get(ids[2]), 13);
  assert.equal(FL.RULES.ace, 25);
});

test('monthly totals stay 214 / 202 when no Triple Captain chip is used', () => {
  const { db } = monthlyFixture();
  const m = FL.monthly(db, 2026, FA.teams(db, 2026));
  assert.deepEqual(m.grid.map((x) => [x.pos, x.team.team_name, x.total]), [[1, 'Gaz Lads', 214], [2, 'Second Squad', 202]]);
  assert.equal(m.grid[0].tripleMonth, null);
  assert.equal(m.grid[1].tripleLabel, null);
});

test('monthly: Triple Captain on the March event triples the captain that event only (×3, not ×2)', () => {
  const { db, a } = monthlyFixture();
  const gaz = FA.teams(db, 2026).find((t) => t.team_name === 'Gaz Lads');
  db.prepare("UPDATE fantasy_teams SET triple_event_id=?, triple_set_at='2026-03-01T09:00' WHERE id=?").run(a, gaz.id);
  const m = FL.monthly(db, 2026, FA.teams(db, 2026));
  const g = m.grid.find((x) => x.team.team_name === 'Gaz Lads');
  const other = m.grid.find((x) => x.team.team_name === 'Second Squad');
  assert.equal(g.months[2], 134, 'March: captain 25×3 instead of 25×2 (+25)');
  assert.equal(g.months[5], 105, 'June stays doubled');
  assert.equal(g.total, 239);
  assert.equal(g.tripleMonth, 2);
  assert.equal(g.tripleLabel, 'March Medal');
  assert.equal(other.total, 202, 'the other team is unchanged');
  assert.equal(other.tripleMonth, null);
  const sq = m.squads.find((s) => s.team.team_name === 'Gaz Lads');
  const p2 = sq.players.find((p) => p.name === 'Player 2');
  assert.equal(p2.months[2], 75);
  assert.equal(p2.months[5], 56);
  assert.equal(sq.tripleLabel, 'March Medal');
});

test('setChip: can set or change before the tee time; cannot set after it; cannot move once spent; a late set does not triple', () => {
  const { db, season, course, ids } = miniSociety([10, 12, 14, 16, 18]);
  const e1 = addEvent(db, { season, course, title: 'Opener', date: '2027-03-01', status: 'scheduled' });
  const e2 = addEvent(db, { season, course, title: 'Later', date: '2027-06-01', status: 'scheduled' });
  db.prepare("UPDATE events SET tee_time='10:00' WHERE id IN (?,?)").run(e1, e2);
  const base = { players: ids.map((id, i) => ({ user_id: id, name: `Player ${i + 1}`, price: 5 })) };
  const names = base.players.map((p) => p.name);
  assert.ok(FA.addTeam(db, 2026, { manager_name: 'Gaz', team_name: 'Gaz Lads', picks: names, captain: 'Player 1' }, base, FL.RULES).ok);
  const team = FA.getTeam(db, 2026, FA.teams(db, 2026)[0].id);
  const ev = (id) => ({ id, event_date: id === e1 ? '2027-03-01' : '2027-06-01', tee_time: '10:00' });

  const early = '2027-02-01T09:00';
  let r = Chip.setChip(db, team, 2026, e1, early);
  assert.equal(r.ok, true); assert.equal(r.event.title, 'Opener');
  Object.assign(team, { triple_event_id: e1, triple_set_at: early });
  assert.equal(Chip.captainMult(team, ev(e1)), 3);
  assert.equal(Chip.captainMult(team, ev(e2)), 2);

  r = Chip.setChip(db, team, 2026, e2, '2027-02-15T09:00');
  assert.equal(r.ok, true, 'can change to a later event before the first one tees off');
  Object.assign(team, { triple_event_id: e2, triple_set_at: '2027-02-15T09:00' });
  assert.equal(Chip.state(db, team, 2026, '2027-02-15T09:00').spent, false);
  assert.equal(Chip.captainMult(team, ev(e2)), 3);

  r = Chip.setChip(db, team, 2026, e1, '2027-03-01T10:00');
  assert.equal(r.ok, false, 'cannot attach the chip to an event that has teed off');
  assert.match(r.errors.triple, /already teed off/);

  r = Chip.setChip(db, team, 2026, '', '2027-06-01T10:00');
  assert.equal(r.ok, false);
  assert.match(r.errors.triple, /already used on Later/);
  r = Chip.setChip(db, team, 2026, e1, '2027-06-02T09:00');
  assert.equal(r.ok, false);

  const lateTeam = { ...team, triple_event_id: e2, triple_set_at: '2027-06-01T10:00' };
  assert.equal(Chip.captainMult(lateTeam, ev(e2)), 2, 'set at the tee time does not count');
});

test('parseRow / saveResults store holes in one on the result', () => {
  const { db, season, course, ids } = miniSociety([10, 12]);
  const ev = addEvent(db, { season, course, title: 'Ace Day', date: '2026-04-01', status: 'scheduled' });
  const bad = parseRow({ aces: '19' });
  assert.equal(bad.ok, false);
  saveResults(db, ev, [
    { user_id: ids[0], stableford: 40, aces: 1 },
    { user_id: ids[1], stableford: 28, aces: 0 },
  ]);
  const rows = db.prepare('SELECT user_id, aces FROM results WHERE event_id=? ORDER BY user_id').all(ev);
  assert.equal(rows.find((r) => r.user_id === ids[0]).aces, 1);
  assert.equal(rows.find((r) => r.user_id === ids[1]).aces, 0);
});

function prices(db) {
  const { R, places } = FL.rulesFrom(getSettings(db));
  const y = db.prepare("SELECT MAX(s.year) y FROM seasons s JOIN events e ON e.event_date IS NOT NULL AND e.season_id=s.id WHERE e.status='completed'").get().y;
  return { R, P: FL.livePrices(db, y, { R, places }) };
}

async function site() {
  const { db } = seedDemoPlusEvents(); setSetting(db, 'feature_fantasy', '1');
  const mk = (name, email, role, username) => {
    const id = users.createUser(db, { name, email, passwordHash: users.hashPassword('password-123'), index: 18, joinedOn: '2025-01-01' });
    db.prepare('UPDATE users SET role=?, username=? WHERE id=?').run(role, username, id); return id;
  };
  const ids = { admin: mk('Player Admin', 'pa@t.example', 'admin', null), a: mk('Player One', 'p1@t.example', 'member', 'player1') };
  const { P } = prices(db);
  assert.equal(P.season, FL.MEMBER_TEAM_SEASON);
  const byPrice = FA.pool(db, P.season, P).slice().sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  let row = db.prepare('SELECT id FROM seasons WHERE year=2027').get();
  const sid = row ? row.id : db.prepare("INSERT INTO seasons(name,year,start_date,end_date) VALUES ('2027',2027,'2027-01-01','2027-12-31')").run().lastInsertRowid;
  db.prepare("UPDATE events SET event_date='2099-01-30', tee_time='10:16' WHERE season_id=? AND status<>'cancelled'").run(sid);
  if (!db.prepare('SELECT 1 FROM events WHERE season_id=?').get(sid)) {
    db.prepare("INSERT INTO events(season_id,title,event_date,tee_time,status) VALUES (?,'Opener','2099-01-30','10:16','scheduled')").run(sid);
  }
  const later = db.prepare("INSERT INTO events(season_id,title,event_date,tee_time,status) VALUES (?,'Autumn Cup','2099-09-15','09:00','scheduled')").run(sid).lastInsertRowid;
  const app = await startApp(db);
  const login = async (who) => { const c = new Client(app.base); assert.equal((await c.login(who)).status, 302, who); return c; };
  return { db, ids, app, later, login, cheap: (n, skip = 0) => byPrice.slice(skip, skip + n).map((p) => p.name), close: app.close };
}

const tok = async (c, p) => { const r = await c.get(p); const m = r.text_.match(/name="_csrf" value="([^"]+)"/); assert.ok(m, 'csrf on ' + p); return m[1]; };
const pairs = (o) => Object.entries(o).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]));
const post = (c, path, form) => c.req('POST', path, { form: pairs(form) });

test('public Fantasy League page (logged out) lists hole-in-one and Triple Captain rules, with no chip form', async () => {
  const s = await site();
  try {
    const r = await new Client(s.app.base).get('/fantasy-league');
    assert.equal(r.status, 200);
    assert.match(r.text_, /Triple Captain chip/);
    assert.match(r.text_, /captain scores ×3 instead of ×2/);
    assert.match(r.text_, /Hole in one:<\/strong> \+25/);
    assert.doesNotMatch(r.text_, /id="fb-triple-form"/);
    assert.doesNotMatch(r.text_, /id="fb-triple"/);
  } finally { await s.close(); }
});

test('my-team shows the Triple Captain selector; a set chip appears on the public team list; it cannot be used after the event tees off', async () => {
  const s = await site();
  try {
    const c = await s.login('player1');
    const five = s.cheap(5);
    let r = await post(c, '/fantasy-league/my-team', { _csrf: await tok(c, '/fantasy-league/my-team'), team_name: 'Fairway Five', picks: five, captain: five[0] });
    assert.equal(r.status, 302);
    const page = await c.get('/fantasy-league/my-team');
    assert.equal(page.status, 200);
    assert.match(page.text_, /id="fb-triple"/);
    assert.match(page.text_, /id="fb-triple-form"/);
    assert.match(page.text_, /id="fb-triple-event"/);
    assert.match(page.text_, /Not yet — save it for a later event/);
    assert.match(page.text_, /Autumn Cup/);

    r = await post(c, '/fantasy-league/my-team/triple-captain', { _csrf: await tok(c, '/fantasy-league/my-team'), triple_event_id: String(s.later) });
    assert.equal(r.status, 302, (r.text_ || '').slice(0, 400));
    const row = s.db.prepare('SELECT triple_event_id FROM fantasy_teams WHERE season=2027 AND user_id=?').get(s.ids.a);
    assert.equal(row.triple_event_id, s.later);

    const anon = new Client(s.app.base);
    const pub = (await anon.get('/fantasy-league')).text_;
    assert.match(pub, /3C: Autumn Cup/);
    assert.doesNotMatch(pub, /id="fb-triple-form"/, 'logged-out visitors do not get the chip form');
    const mine = (await c.get('/fantasy-league')).text_;
    assert.match(mine, /id="fl-my-triple"/);
    assert.match(mine, /Triple Captain set for Autumn Cup/);

    s.db.prepare("UPDATE events SET event_date='2000-01-01', tee_time='09:00' WHERE id=?").run(s.later);
    const deny = await post(c, '/fantasy-league/my-team/triple-captain', { _csrf: await tok(c, '/fantasy-league/my-team'), triple_event_id: '' });
    assert.equal(deny.status, 422);
    assert.match(deny.text_, /already used on Autumn Cup/);
    assert.equal(s.db.prepare('SELECT triple_event_id FROM fantasy_teams WHERE season=2027 AND user_id=?').get(s.ids.a).triple_event_id, s.later);
    const used = (await c.get('/fantasy-league/my-team')).text_;
    assert.match(used, /id="fb-triple-used"/);
    assert.doesNotMatch(used, /id="fb-triple-form"/);

    // After the season's first tee the squad is locked, but a manager with a team can still see the spent chip
    const first = s.db.prepare("SELECT id FROM events WHERE season_id=(SELECT id FROM seasons WHERE year=2027) AND title<>'Autumn Cup' ORDER BY event_date, id LIMIT 1").get();
    if (first) s.db.prepare("UPDATE events SET event_date='2000-01-02', tee_time='08:00' WHERE id=?").run(first.id);
    const locked = await c.get('/fantasy-league/my-team');
    assert.equal(locked.status, 200);
    assert.match(locked.text_, /id="fb-triple-used"/);
    assert.match(locked.text_, /Triple Captain/);
  } finally { await s.close(); }
});

test('cannot play the Triple Captain chip on an event that has already teed off', async () => {
  const s = await site();
  try {
    const c = await s.login('player1');
    const five = s.cheap(5);
    assert.equal((await post(c, '/fantasy-league/my-team', { _csrf: await tok(c, '/fantasy-league/my-team'), team_name: 'Late Chip', picks: five, captain: five[0] })).status, 302);
    s.db.prepare("UPDATE events SET event_date='2000-06-01', tee_time='09:00' WHERE id=?").run(s.later);
    const deny = await post(c, '/fantasy-league/my-team/triple-captain', { _csrf: await tok(c, '/fantasy-league/my-team'), triple_event_id: String(s.later) });
    assert.equal(deny.status, 422);
    assert.match(deny.text_, /already teed off/);
    assert.equal(s.db.prepare('SELECT triple_event_id FROM fantasy_teams WHERE season=2027 AND user_id=?').get(s.ids.a).triple_event_id, null);
  } finally { await s.close(); }
});

test('admin results form shows and saves holes in one', async () => {
  const s = await site();
  try {
    const adm = await s.login('pa@t.example');
    const ev = s.db.prepare("SELECT id FROM events WHERE title='Autumn Cup'").get().id;
    const uid = s.db.prepare("SELECT id FROM users WHERE status='active' ORDER BY name LIMIT 1").get().id;
    const page = await adm.get('/admin/events/' + ev + '/results');
    assert.equal(page.status, 200);
    assert.match(page.text_, /Holes in one/);
    assert.match(page.text_, new RegExp('name="rows\\[u' + uid + '\\]\\[aces\\]"'));
    const body = { ['rows[u' + uid + '][stableford]']: '41', ['rows[u' + uid + '][aces]']: '1' };
    const save = await post(adm, '/admin/events/' + ev + '/results', { _csrf: await tok(adm, '/admin/events/' + ev + '/results'), ...body });
    assert.equal(save.status, 302, (save.text_ || '').slice(0, 400));
    const row = s.db.prepare('SELECT aces, stableford FROM results WHERE event_id=? AND user_id=?').get(ev, uid);
    assert.equal(row.aces, 1);
    const again = await adm.get('/admin/events/' + ev + '/results');
    assert.match(again.text_, new RegExp('name="rows\\[u' + uid + '\\]\\[aces\\]"[^>]*value="1"'));
  } finally { await s.close(); }
});
