'use strict';
// Fantasy League mini-leagues: admin-run (create, rename, delete, put teams in by hand), one league per team,
// tables ranked on the main table's points, and the member's own mini-league on My team and the Fantasy League page.
process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, setSetting } = require('../src/db');
const users = require('../src/lib/users');
const FL = require('../src/lib/fantasy');
const FA = require('../src/lib/fantasy-admin');
const FM = require('../src/lib/fantasy-mini');
const { miniSociety, addEvent, startApp, Client } = require('./helpers');

test('mini-league tables use the main table points (captain double), re-ranked inside each league; ties share a place', () => {
  const { db, season, course, ids } = miniSociety([10, 12, 14, 16, 18]);
  const res = (ev, uid, pos, stb = 30) => db.prepare('INSERT INTO results(event_id,user_id,stableford_in,stableford,position) VALUES (?,?,?,?,?)').run(ev, uid, stb, stb, pos);
  const base = { players: ids.map((id, i) => ({ user_id: id, name: `Player ${i + 1}`, price: 5 })) };
  const names = base.players.map((p) => p.name);
  const mk = (team, cap) => { const r = FA.addTeam(db, 2026, { manager_name: 'Mgr ' + team, team_name: team, picks: names, captain: cap }, base, FL.RULES); assert.ok(r.ok, team); return r.row.id; };
  const t = { a: mk('Team 1', 'Player 1'), b: mk('Team 2', 'Player 2'), c: mk('Team 3', 'Player 3'), d: mk('Team 4', 'Player 1'), e: mk('Team 5', 'Player 5') };
  const A = FM.create(db, 2026, 'League A').row; const B = FM.create(db, 2026, 'League B').row;
  for (const k of ['a', 'b', 'c']) assert.ok(FM.assign(db, 2026, t[k], A.id).ok);
  assert.ok(FM.assign(db, 2026, t.d, B.id).ok);

  // before any event: no points yet, everyone listed, size warning for leagues that aren't 4
  let teams = FA.teams(db, 2026); let tb = FM.tables(db, 2026, teams, FL.monthly(db, 2026, teams));
  assert.equal(tb.scored, false);
  assert.deepEqual(tb.leagues.map((l) => [l.name, l.count, l.warn]), [['League A', 3, true], ['League B', 1, true]]);
  assert.deepEqual(tb.unassigned.map((x) => x.team_name), ['Team 5']);

  const ev = addEvent(db, { season, course, title: 'March Medal', date: '2026-03-14', status: 'completed' });
  res(ev, ids[0], 1, 38); res(ev, ids[1], 2); res(ev, ids[2], 3); res(ev, ids[3], 4);
  teams = FA.teams(db, 2026); const ml = FL.monthly(db, 2026, teams); tb = FM.tables(db, 2026, teams, ml);
  assert.equal(tb.scored, true);
  const main = new Map(ml.grid.map((g) => [g.team.id, g.total]));
  const la = tb.leagues.find((l) => l.id === A.id);
  for (const r of la.rows) assert.equal(r.total, main.get(r.team.id), 'same points as the main table');
  assert.deepEqual(la.rows.map((r) => [r.pos, r.team.team_name]), [[1, 'Team 1'], [2, 'Team 2'], [3, 'Team 3']], 'captain doubled: Player 1 won');
  assert.ok(main.get(t.a) > main.get(t.b) && main.get(t.b) > main.get(t.c));
  assert.deepEqual(tb.leagues.find((l) => l.id === B.id).rows.map((r) => [r.pos, r.team.team_name]), [[1, 'Team 4']], 'own positions, not the main table ones');
  // ties share a place
  const tied = FM.rank([{ team: { id: 1, team_name: 'Y' }, total: 10 }, { team: { id: 2, team_name: 'X' }, total: 10 }, { team: { id: 3, team_name: 'Z' }, total: 4 }]);
  assert.deepEqual(tied.map((r) => [r.pos, r.tied, r.team.team_name]), [[1, true, 'X'], [1, true, 'Y'], [3, false, 'Z']]);
});

test('one mini-league per team: enforced by the DB and by the server rules; moves, take-outs, renames and deletes', () => {
  const { db, ids } = miniSociety([10, 12, 14, 16, 18]);
  const base = { players: ids.map((id, i) => ({ user_id: id, name: `Player ${i + 1}`, price: 5 })) };
  const names = base.players.map((p) => p.name);
  const tA = FA.addTeam(db, 2026, { manager_name: 'M1', team_name: 'T1', picks: names, captain: 'Player 1' }, base, FL.RULES).row.id;
  const tOld = FA.addTeam(db, 2025, { manager_name: 'M2', team_name: 'Old', picks: names, captain: 'Player 1' }, base, FL.RULES).row.id;
  const A = FM.create(db, 2026, 'League A').row; const B = FM.create(db, 2026, 'League B').row;
  assert.equal(FM.create(db, 2026, ' league   a ').ok, false, 'names are unique (any case/spacing)');
  assert.equal(FM.create(db, 2026, '').ok, false);
  assert.ok(FM.create(db, 2025, 'League A').ok, 'another season may reuse a name');
  assert.ok(FM.assign(db, 2026, tA, A.id).ok);
  assert.throws(() => db.prepare('INSERT INTO fantasy_mini_league_teams(league_id, team_id) VALUES (?,?)').run(B.id, tA), /UNIQUE/, 'DB refuses a second league');
  assert.equal(FM.assign(db, 2026, tA, A.id).ok, false, 'already there');
  const mv = FM.assign(db, 2026, tA, B.id); assert.ok(mv.ok); assert.equal(mv.from.id, A.id); assert.equal(mv.to.id, B.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fantasy_mini_league_teams WHERE team_id=?').get(tA).n, 1);
  assert.equal(FM.leagueOfTeam(db, tA).id, B.id);
  assert.equal(FM.assign(db, 2026, tOld, A.id).ok, false, 'a team from another season is refused');
  assert.equal(FM.assign(db, 2026, tA, 99999).ok, false, 'unknown league refused');
  assert.ok(FM.assign(db, 2026, tA, '').ok, 'take out'); assert.equal(FM.leagueOfTeam(db, tA), null);
  assert.equal(FM.rename(db, 2026, A.id, 'League B').ok, false, 'rename clash refused');
  assert.ok(FM.rename(db, 2026, A.id, 'League C').ok); assert.equal(FM.getLeague(db, 2026, A.id).name, 'League C');
  FM.assign(db, 2026, tA, A.id);
  const del = FM.remove(db, 2026, A.id); assert.ok(del.ok); assert.equal(del.teams, 1);
  assert.equal(FM.leagueOfTeam(db, tA), null); assert.ok(db.prepare('SELECT 1 FROM fantasy_teams WHERE id=?').get(tA), 'the team itself is untouched');
  FM.assign(db, 2026, tA, B.id); FA.removeTeam(db, 2026, tA);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fantasy_mini_league_teams').get().n, 0, 'removing a team removes its league link');
});

// ---- a demo site (demo seed + completed events, member usernames, the generated 2027 price list) ----
const { setSetting: _ss, getSettings } = require('../src/db');
const { seedDemoPlusEvents } = require('./helpers');

async function setup() {
  const { db } = seedDemoPlusEvents(); setSetting(db, 'feature_fantasy', '1');
  const { R, places } = FL.rulesFrom(getSettings(db));
  const y = db.prepare("SELECT MAX(s.year) y FROM seasons s JOIN events e ON e.season_id=s.id WHERE e.status='completed'").get().y;
  const P = FL.livePrices(db, y, { R, places }); assert.equal(P.season, 2027);
  const byPrice = FA.pool(db, 2027, P).slice().sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  const cheap = (n, skip = 0) => byPrice.slice(skip, skip + n).map((p) => p.name);
  const mk = (name, email, role, username) => {
    const id = users.createUser(db, { name, email, passwordHash: users.hashPassword('password-123'), index: 18, joinedOn: '2025-01-01' });
    db.prepare('UPDATE users SET role=?, username=? WHERE id=?').run(role, username, id); return id;
  };
  const ids = { admin: mk('Player Admin', 'pa@t.example', 'admin', null) };
  const teams = {};
  for (let i = 1; i <= 5; i++) {
    ids[i] = mk(`Player ${i}`, `p${i}@t.example`, 'member', `player${i}`);
    if (i <= 4) { const r = FA.addTeam(db, 2027, { user_id: String(ids[i]), team_name: `Team ${i}`, picks: cheap(5, i), captain: cheap(1, i)[0] }, P, R, null, { requireMember: true }); assert.ok(r.ok, JSON.stringify(r.errors)); teams[i] = r.row.id; }
  }
  const app = await startApp(db);
  const login = async (who) => { const c = new Client(app.base); assert.equal((await c.login(who)).status, 302, who); return c; };
  return { db, ids, teams, app, login, close: app.close, R };
}
const tok = async (c, p) => { const r = await c.get(p); const m = r.text_.match(/name="_csrf" value="([^"]+)"/); assert.ok(m, 'csrf on ' + p); return m[1]; };
const post = async (c, path, form, page = '/fantasy-league') => c.req('POST', path, { form: { _csrf: await tok(c, page), ...form } });
const count = (db) => db.prepare('SELECT (SELECT COUNT(*) FROM fantasy_mini_leagues) l, (SELECT COUNT(*) FROM fantasy_mini_league_teams) m').get();

test('admin creates, fills, moves, renames and deletes mini-leagues from the Fantasy League page', async (t) => {
  const s = await setup(); t.after(s.close);
  const adm = await s.login('pa@t.example');
  const page = await adm.get('/fantasy-league');
  assert.match(page.text_, /id="fl-mini-admin"/); assert.match(page.text_, /No mini-leagues yet/); assert.match(page.text_, /Not in a mini-league \(4\)/);
  let r = await post(adm, '/fantasy-league/admin/mini-leagues', { name: 'League A' }); assert.equal(r.status, 302); assert.match(r.headers.get('location'), /#fl-mini-admin$/);
  await post(adm, '/fantasy-league/admin/mini-leagues', { name: 'League B' });
  r = await post(adm, '/fantasy-league/admin/mini-leagues', { name: 'league a' }); assert.equal(count(s.db).l, 2, 'duplicate name refused');
  const [A, B] = FM.leagues(s.db, 2027);
  for (const i of [1, 2, 3]) assert.equal((await post(adm, '/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[i], league_id: A.id })).status, 302);
  let p = (await adm.get('/fantasy-league')).text_;
  assert.match(p, /This league has 3 teams; leagues are normally 4/, 'gentle size warning');
  assert.match(p, /Not in a mini-league \(1\)/); assert.match(p, /Team 4 \(Player 4\)/);
  await post(adm, '/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[4], league_id: A.id });
  p = (await adm.get('/fantasy-league')).text_;
  assert.doesNotMatch(p.split('id="fl-mini-ad-' + A.id + '"')[1].split('fl-mini-ad-' + B.id)[0], /Heads up/, 'no warning at exactly 4');
  assert.match(p, /Every team is in a mini-league/);
  // move: still one membership
  await post(adm, '/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[4], league_id: B.id });
  assert.equal(FM.leagueOfTeam(s.db, s.teams[4]).id, B.id); assert.equal(count(s.db).m, 4);
  await post(adm, '/fantasy-league/admin/mini-leagues/' + B.id + '/rename', { name: 'League Z' });
  assert.equal(FM.getLeague(s.db, 2027, B.id).name, 'League Z');
  await post(adm, '/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[4], league_id: '' });
  assert.equal(FM.leagueOfTeam(s.db, s.teams[4]), null);
  await post(adm, '/fantasy-league/admin/mini-leagues/' + B.id + '/delete', {});
  assert.equal(count(s.db).l, 1); assert.equal(FA.teams(s.db, 2027).length, 4, 'teams untouched');
  const audit = s.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'fantasy_mini_%'").all().map((a) => a.action);
  for (const a of ['fantasy_mini_create', 'fantasy_mini_assign', 'fantasy_mini_rename', 'fantasy_mini_delete']) assert.ok(audit.includes(a), a);
});

test('only admin can create/assign/move/rename/delete: members get 403, visitors go to login, no CSRF = 403', async (t) => {
  const s = await setup(); t.after(s.close);
  const A = FM.create(s.db, 2027, 'League A').row; FM.assign(s.db, 2027, s.teams[1], A.id);
  const before = JSON.stringify([FM.leagues(s.db, 2027), count(s.db)]);
  const m = await s.login('player2');
  const tries = [['/fantasy-league/admin/mini-leagues', { name: 'Mine' }], ['/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[2], league_id: A.id }],
    ['/fantasy-league/admin/mini-leagues/assign', { team_id: s.teams[1], league_id: '' }], [`/fantasy-league/admin/mini-leagues/${A.id}/rename`, { name: 'Hacked' }], [`/fantasy-league/admin/mini-leagues/${A.id}/delete`, {}]];
  for (const [path, form] of tries) assert.equal((await post(m, path, form)).status, 403, path);
  const anon = new Client(s.app.base);
  for (const [path, form] of tries) { const r = await post(anon, path, form, '/login'); assert.equal(r.status, 302, path); assert.match(r.headers.get('location'), /^\/login/); }
  const adm = await s.login('pa@t.example');
  assert.equal((await adm.req('POST', '/fantasy-league/admin/mini-leagues', { form: { name: 'No token' } })).status, 403, 'CSRF checked');
  assert.equal(JSON.stringify([FM.leagues(s.db, 2027), count(s.db)]), before, 'nothing changed');
  assert.doesNotMatch((await m.get('/fantasy-league')).text_, /fl-mini-admin/, 'members never see the admin card');
  // there is no member-created league or join-code flow
  for (const p of ['/fantasy-league/mini-leagues/new', '/fantasy-league/mini-leagues/join']) assert.equal((await m.get(p)).status, 404, p);
});

test('members see their own mini-league on My team and the Fantasy League page; league pages follow the main table (public)', async (t) => {
  const s = await setup(); t.after(s.close);
  const A = FM.create(s.db, 2027, 'League A').row; const B = FM.create(s.db, 2027, 'League B').row;
  for (const i of [1, 2, 3]) FM.assign(s.db, 2027, s.teams[i], A.id);
  FM.assign(s.db, 2027, s.teams[4], B.id);
  const c = await s.login('player1');
  const fl = (await c.get('/fantasy-league')).text_;
  assert.match(fl, /id="fl-my-mini"/); assert.match(fl, /My mini-league: League A/); assert.match(fl, /No points yet/);
  assert.match(fl, new RegExp(`href="/fantasy-league/mini-leagues/${A.id}"`));
  const mineBlock = fl.split('id="fl-my-mini"')[1].split('</section>')[0];
  assert.match(mineBlock, /Team 1<\/strong> \(you\)/); assert.match(mineBlock, /Team 2/); assert.doesNotMatch(mineBlock, /Team 4/, 'only their own league');
  assert.match(mineBlock, /no points yet/);
  const mt = await c.get('/fantasy-league/my-team'); assert.equal(mt.status, 200);
  assert.match(mt.text_, /id="fl-my-mini-card"/); assert.match(mt.text_, /My mini-league: League A/);
  const lp = await c.get(`/fantasy-league/mini-leagues/${A.id}`); assert.equal(lp.status, 200);
  assert.match(lp.text_, /League A \(3 teams\)/); assert.match(lp.text_, /fl-mini-me/); assert.match(lp.text_, /League B/);
  // a member with no team / a team not in a league
  const p5 = await s.login('player5'); assert.doesNotMatch((await p5.get('/fantasy-league')).text_, /id="fl-my-mini"/);
  FM.assign(s.db, 2027, s.teams[4], '');
  const p4 = (await (await s.login('player4')).get('/fantasy-league')).text_; assert.match(p4, /not in a mini-league yet/);
  // visitors: same as the main table (public unless the site is members-only)
  const anon = new Client(s.app.base);
  const ap = await anon.get(`/fantasy-league/mini-leagues/${A.id}`); assert.equal(ap.status, 200); assert.doesNotMatch(ap.text_, /fl-mini-me/);
  assert.match((await anon.get('/fantasy-league')).text_, /id="fl-mini-list"/);
  assert.equal((await anon.get('/fantasy-league/mini-leagues/99999')).status, 404);
  setSetting(s.db, 'members_only', '1');
  const mo = await anon.get(`/fantasy-league/mini-leagues/${A.id}`); assert.equal(mo.status, 302); assert.match(mo.headers.get('location'), /^\/login/);
  assert.equal((await anon.get('/fantasy-league')).status, 302, 'same rule as the main table');
});

test('mini-leagues do not change the team rules (one team per member, my-team still works)', async (t) => {
  const s = await setup(); t.after(s.close);
  const A = FM.create(s.db, 2027, 'League A').row; FM.assign(s.db, 2027, s.teams[1], A.id);
  const c = await s.login('player1');
  assert.equal((await c.get('/fantasy-league/my-team')).status, 200);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM fantasy_teams WHERE season=2027 AND user_id=?').get(s.ids[1]).n, 1);
});
