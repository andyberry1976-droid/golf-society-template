'use strict';
/** Public pages for the side competitions: Birdie League, FedEx, matchplay, majors, hall of fame, rules. */
const express = require('express');
const q = require('../lib/queries');
const comps = require('../lib/comps');
const Soc = require('../lib/society');
const CompPrizes = require('../lib/comp-prizes');
const { tournamentBoard } = require('../lib/engine');
const { wrap, requireLogin } = require('../lib/guards');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// cache-busting ?v= for a public file: short content hash, so a replaced clip is refetched (static files are cached 7d)
const verCache = new Map();
function assetUrl(url) {
  const file = path.join(__dirname, '..', '..', 'public', url);
  try {
    const st = fs.statSync(file); const key = `${file}:${st.size}:${st.mtimeMs}`;
    if (!verCache.has(key)) verCache.set(key, crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10));
    return `${url}?v=${verCache.get(key)}`;
  } catch { return url; }
}

const router = express.Router();
// matchplay competitions, newest season first
const MP_ORDER = 'SELECT c.* FROM mp_comps c LEFT JOIN seasons s ON s.id=c.season_id ORDER BY s.year DESC, c.id DESC';
// members-only sites hide these from visitors like the other public pages
router.use(['/competitions', '/birdie-league', '/fedex', '/matchplay', '/majors', '/hall-of-fame', '/handicaps'], (req, res, next) => {
  if (req.settings.members_only === '1' && !req.user) return res.redirect('/login');
  next();
});

router.get('/competitions', wrap((req, res) => {
  const db = req.app.locals.db;
  const season = q.currentSeason(db);
  const lead = (comp) => (season ? comps.compTable(db, comp, season.id).rows[0] : null);
  const mp = (season && db.prepare('SELECT id FROM mp_comps WHERE season_id=? ORDER BY id DESC LIMIT 1').get(season.id)) || db.prepare(MP_ORDER + ' LIMIT 1').get();
  res.render('competitions', {
    oomCard: (() => { const P = require('../lib/points'); const s = P.parseScheme(req.settings.oom_default_scheme); if (s.mode !== 'score') return 'Points for every finishing position.'; const n = s.bestN; return n ? `Best ${n} stableford scores count.${s.tiebreak === 'average' ? ' Ties: best average.' : s.countback ? ` ${require('../lib/view-helpers').ordinal ? require('../lib/view-helpers').ordinal(n + 1) : (n + 1) + 'th'} breaks ties.` : ''}` : 'Every stableford score counts.'; })(),
    title: 'Competitions', active: 'comps', season, birdie: lead('birdie'), fedex: lead('fedex'),
    tours: season ? db.prepare('SELECT * FROM tournaments WHERE season_id=? ORDER BY id').all(season.id).map((t) => ({ ...t, board: tournamentBoard(db, t.id) })) : [],
    mp: mp ? comps.bracket(db, mp.id) : null,
  });
}));

function compPage(comp, view, title) {
  return wrap((req, res) => {
    const db = req.app.locals.db;
    const season = q.pickSeason(db, req.query.season);
    const t = season ? comps.compTable(db, comp, season.id) : { events: [], rows: [], holder: null };
    const prizeBox = season ? CompPrizes.forComp(req.settings, season.year, comp) : null;
    const F = require('../lib/fedex'); const sc = F.scheme(req.app.locals.site);
    res.render(view, { title, active: 'comps', seasons: q.seasons(db), season, t, prizeBox, fedexScheme: comp === 'fedex' ? sc : null, fedexText: res.locals.copy.text('fedex_lead', F.describe(sc)) });
  });
}
router.get('/birdie-league', compPage('birdie', 'birdie', 'Birdie League'));
router.get('/fedex', compPage('fedex', 'fedex', 'FedEx Cup'));

router.get('/matchplay', wrap((req, res) => {
  const db = req.app.locals.db;
  const all = db.prepare(MP_ORDER).all();
  const cur = q.currentSeason(db);
  const sel = all.find((c) => String(c.id) === String(req.query.comp)) || (cur && all.find((c) => c.season_id === cur.id)) || all[0];
  let prizeBox = null;
  if (sel && sel.season_id) {
    const sy = db.prepare('SELECT year FROM seasons WHERE id=?').get(sel.season_id);
    if (sy) prizeBox = CompPrizes.forComp(req.settings, sy.year, 'matchplay');
  }
  res.render('matchplay', { title: 'Matchplay', active: 'comps', all, b: sel ? comps.bracket(db, sel.id) : null, prizeBox });
}));

router.get('/majors', wrap((req, res) => {
  const db = req.app.locals.db;
  const allSeasons = req.query.season === 'all';
  const season = allSeasons ? null : q.pickSeason(db, req.query.season);
  const tours = db.prepare('SELECT t.*, s.name AS season_name FROM tournaments t JOIN seasons s ON s.id=t.season_id WHERE (? IS NULL OR t.season_id=?) ORDER BY s.year DESC, t.id').all(season && season.id, season && season.id)
    .map((t) => ({ ...t, board: tournamentBoard(db, t.id) }));
  res.render('majors', { title: 'Majors & Euro', active: 'comps', tours, seasons: q.seasons(db), season, allSeasons });
}));

router.get('/hall-of-fame', wrap((req, res) => {
  const db = req.app.locals.db;
  res.render('hall-of-fame', { title: 'Hall of fame', active: 'fame', h: comps.hallOfFame(db, req.app.locals.site), keys: Soc.TITLE_KEYS });
}));

router.get('/handicaps', wrap((req, res) => {
  const db = req.app.locals.db;
  const cfg = Soc.parseSocietyHcp(req.settings.society_hcp);
  const cur = q.currentSeason(db);
  const season = q.pickSeason(db, req.query.season);
  if (season && cur && season.id !== cur.id) {
    // a past season: the handicap records as published that year (history; current handicaps are unchanged)
    const past = db.prepare(`SELECT h.*, u.name, u.nickname, u.status, u.id FROM season_handicaps h JOIN users u ON u.id=h.user_id WHERE h.season_id=? ORDER BY h.rank, u.name`).all(season.id)
      .map((r) => { const a = Soc.parseAchievements(r.achievements); return { ...r, badges: Soc.badges(a) }; });
    return res.render('handicaps', { title: `Handicap Records ${season.name}`, active: 'handicaps', rows: [], past, keys: Soc.TITLE_KEYS, season, seasons: q.seasons(db) });
  }
  const jan = db.prepare('SELECT index_after FROM handicap_history WHERE user_id=? AND effective_on<=? ORDER BY seq DESC LIMIT 1');
  const hist = db.prepare('SELECT MIN(index_after) v FROM handicap_history WHERE user_id=?');
  const rows = db.prepare("SELECT id,name,nickname,handicap_index,lowest_index,achievements,subs_paid FROM users WHERE status='active' AND plays=1 AND handicap_index IS NOT NULL").all()
    .map((u) => {
      const a = Soc.parseAchievements(u.achievements);
      const h = hist.get(u.id).v;
      const j = season ? jan.get(u.id, season.start_date) : null;
      return { ...u, badges: Soc.badges(a), jan: j ? j.index_after : null, playing: Soc.playingFromIndex(u.handicap_index), cat: Soc.category(u.handicap_index, cfg),
        lowest: [u.lowest_index, h].filter((v) => v != null).reduce((m, v) => Math.min(m, v), Infinity) };
    })
    .sort((a, b) => a.handicap_index - b.handicap_index || a.name.localeCompare(b.name));
  rows.forEach((r, i) => { r.rank = i && rows[i - 1].handicap_index === r.handicap_index ? rows[i - 1].rank : i + 1; });
  res.render('handicaps', { title: 'Handicap Records', active: 'handicaps', rows, past: null, keys: Soc.TITLE_KEYS, season, seasons: q.seasons(db) });
}));

router.get('/ryder-cup', wrap((req, res) => {
  const db = req.app.locals.db;
  const names = new Map(db.prepare('SELECT id,name,status FROM users').all().map((u) => [u.id, u]));
  const nm = (ids) => String(ids).split(',').filter(Boolean).map((i) => (names.get(+i) || { name: '?' }).name);
  // ?year=YYYY picks one cup (default: the latest); every year on record goes in the dropdown
  const all = db.prepare('SELECT id,year,team_a,team_b,score_a,score_b FROM ryder_cups ORDER BY year DESC').all();
  const want = parseInt(req.query.year, 10);
  const pick = all.find((c) => c.year === want) || all[0];
  const cups = (pick ? db.prepare('SELECT * FROM ryder_cups WHERE id=?').all(pick.id) : []).map((c) => {
    const ms = db.prepare('SELECT * FROM ryder_matches WHERE cup_id=? ORDER BY session_no, match_no').all(c.id);
    const pa = (w) => (w === 'A' ? 1 : w === 'H' ? 0.5 : 0);
    const pts = {}; const sessions = []; let ra = 0; let rb = 0;
    for (const m of ms) {
      let s = sessions[m.session_no - 1];
      if (!s) { s = sessions[m.session_no - 1] = { name: m.session_name, a: 0, b: 0, matches: [] }; }
      const p = pa(m.winner); s.a += p; s.b += 1 - p;
      for (const i of m.a_ids.split(',')) pts[i] = (pts[i] || 0) + p;
      for (const i of m.b_ids.split(',')) pts[i] = (pts[i] || 0) + 1 - p;
      s.matches.push({ ...m, a: nm(m.a_ids), b: nm(m.b_ids), pa: p, pb: 1 - p });
    }
    for (const s of sessions) { ra += s.a; rb += s.b; s.ra = ra; s.rb = rb; }
    const players = db.prepare('SELECT p.*, u.name, u.status FROM ryder_players p JOIN users u ON u.id=p.user_id WHERE p.cup_id=?').all(c.id)
      .map((p) => ({ ...p, points: pts[p.user_id] || 0 }))
      .sort((x, y) => y.points - x.points || x.name.localeCompare(y.name));
    // only local audio files under /audio/ are played
    const audio = /^\/audio\/[\w.-]+\.(mp3|ogg|m4a)$/.test(c.audio || '') ? assetUrl(c.audio) : null;
    return { ...c, audio, captainA: c.captain_a_id ? nm(c.captain_a_id)[0] : null, captainB: c.captain_b_id ? nm(c.captain_b_id)[0] : null, sessions, teamA: players.filter((p) => p.team === 'A'), teamB: players.filter((p) => p.team === 'B') };
  });
  res.render('ryder', { title: 'Ryder Cup', active: 'comps', cups, years: all, year: pick ? pick.year : null });
}));

router.get('/texas-scramble', (req, res) => res.render('scramble', { title: 'Texas Scramble', active: 'comps', events: require('../lib/scramble').list(req.app.locals.db) }));

// The public Birthdays page was retired (Oct 2026); old links go home. Dates of birth stay admin-only.
router.get('/birthdays', (req, res) => res.redirect(301, '/'));

// the published price list (sites/<site>/fantasy-prices.json) for the next Fantasy League season
function fantasyBase(req) {
  const FL = require('../lib/fantasy'); const fs = require('fs'); const path = require('path');
  const site = require('../site').load(); const file = site && site.dir && path.join(site.dir, 'fantasy-prices.json');
  const { R, places } = FL.rulesFrom(req.settings);
  let prices = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (!prices) { // no hand-tuned file: generate from the latest season with results
    const db = req.app.locals.db; const y = db.prepare("SELECT MAX(s.year) y FROM seasons s JOIN events e ON e.season_id=s.id WHERE e.status='completed'").get().y;
    prices = y ? FL.livePrices(db, y, { R, places }) : null;
  }
  const season = (prices && prices.season) || (q.currentSeason(req.app.locals.db) || {}).year || new Date().getFullYear();
  return { R: FL.rulesFor(prices, R), PP: places, prices, season };
}
// mini-league tables for a season (same points as the main table); ml = fantasy.monthly() if already worked out
function miniTables(req, teams, ml) {
  const db = req.app.locals.db; const { R, PP, season } = fantasyBase(req);
  const all = teams || require('../lib/fantasy-admin').teams(db, season);
  const m = ml !== undefined ? ml : (all.length ? require('../lib/fantasy').monthly(db, season, all, R, PP) : null);
  return require('../lib/fantasy-mini').tables(db, season, all, m);
}
// the member's own mini-league: { league, scored } or { league: null, any } when they're not in one
function myMini(req, teamId) {
  const t = miniTables(req);
  return { league: require('../lib/fantasy-mini').forTeam(t, teamId), scored: t.scored, any: t.leagues.length > 0, teamId };
}
function fantasyPage(req, res, extra = {}) {
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin');
  const { R, PP, prices, season } = fantasyBase(req);
  const added = db.prepare('SELECT COUNT(*) n FROM fantasy_pool WHERE season=?').get(season).n;
  const shown = prices || added ? { season, basedOn: prices && prices.basedOn, method: prices && prices.method, players: FA.pool(db, season, prices) } : null;
  const isAdmin = !!(req.user && req.user.role === 'admin');
  const teams = FA.teams(db, season);
  const myTeam = req.user && season === require('../lib/fantasy').MEMBER_TEAM_SEASON ? { team: teams.find((t) => t.user_id === req.user.id) || null, lock: require('../lib/fantasy-lock').memberLock(db, season) } : null;
  const ml = teams.length ? require('../lib/fantasy').monthly(db, season, teams, R, PP) : null;
  const Chip = require('../lib/fantasy-chip');
  for (const t of teams) {
    const scored = ml && ml.squads.find((x) => x.team.id === t.id);
    const st = Chip.state(db, t, season);
    t.tripleLabel = (scored && scored.tripleLabel) || (st.event && st.usedLabel) || null;
  }
  const mini = miniTables(req, teams, ml);
  if (myTeam) myTeam.mini = myTeam.team ? require('../lib/fantasy-mini').forTeam(mini, myTeam.team.id) : null;
  if (myTeam && myTeam.team) myTeam.chip = Chip.state(db, myTeam.team, season);
  res.render('fantasy', {
    myTeam, mini,
    title: 'Fantasy League', active: 'fantasy', R, PP, prices: shown, teams, isAdmin, season, ml,
    fa: isAdmin ? { season, members: db.prepare("SELECT id, name FROM users WHERE status='active' ORDER BY name").all(), errors: {}, values: {}, form: null, ...extra } : null,
  });
}
router.get('/fantasy-league', (req, res) => fantasyPage(req, res));

// ---- Fantasy League admin: add golfers to the pool, enter teams on someone's behalf (admin only; CSRF checked app-wide) ----
const faAdmin = [require('../lib/guards').adminOnly];
const faDone = (req, res, r, okMsg, form) => {
  if (!r.ok) { res.status(422); return fantasyPage(req, res, { errors: r.errors || {}, values: r.values || {}, form }); }
  req.flash('ok', okMsg); res.redirect('/fantasy-league#fl-admin');
};
router.post('/fantasy-league/admin/players', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin'); const { prices, season } = fantasyBase(req);
  const r = FA.addPlayer(db, season, req.body, prices, req.user.id);
  if (r.ok) q.audit(db, req.user.id, 'fantasy_add_player', `${season}: ${r.row.name} £${r.row.price}m`);
  faDone(req, res, r, r.ok && `Added ${r.row.name} to the ${season} player pool at £${r.row.price.toFixed(1)}m.`, 'player');
}));
router.post('/fantasy-league/admin/players/:id(\\d+)/delete', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin'); const { season } = fantasyBase(req);
  const r = FA.removePlayer(db, season, Number(req.params.id));
  if (!r.ok) { req.flash('err', r.error); return res.redirect('/fantasy-league#fl-admin'); }
  q.audit(db, req.user.id, 'fantasy_remove_player', `${season}: ${r.row.name}`);
  req.flash('ok', `Removed ${r.row.name} from the player pool.`); res.redirect('/fantasy-league#fl-admin');
}));
router.post('/fantasy-league/admin/teams', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin'); const { R, prices, season } = fantasyBase(req);
  const r = FA.addTeam(db, season, req.body, prices, R, req.user.id);
  if (r.ok) q.audit(db, req.user.id, 'fantasy_add_team', `${season}: "${r.row.team_name}" (${r.row.manager_name}) ${r.row.picks.map((p) => p.name).join(', ')}; captain ${r.row.captain}; £${r.row.cost}m`);
  faDone(req, res, r, r.ok && `Entered “${r.row.team_name}” for ${r.row.manager_name} (£${r.row.cost}m, captain ${r.row.captain}).`, 'team');
}));
// ---- Fantasy League: a logged-in member picks ONE team linked to their own profile (2027 season only) ----
// Same rules and validation as admin-entered teams (FA.checkTeam). The team is always their own (no team id in the URL).
function memberTarget(req, res) {
  const db = req.app.locals.db; const base = fantasyBase(req);
  if (base.season !== require('../lib/fantasy').MEMBER_TEAM_SEASON) { res.status(404).render('error', { title: 'Not found', code: 404, message: 'Picking your own team is only available for the 2027 Fantasy League.' }); return null; }
  const row = db.prepare('SELECT id FROM fantasy_teams WHERE season=? AND user_id=? ORDER BY id LIMIT 1').get(base.season, req.user.id);
  return { ...base, team: row ? require('../lib/fantasy-admin').getTeam(db, base.season, row.id) : null, lock: require('../lib/fantasy-lock').memberLock(db, base.season) };
}
const lockedPage = (req, res, t, status = 200) => res.status(status).render('fantasy-my-team-locked', { title: 'Teams locked', active: 'fantasy', season: t.season, team: t.team, lock: t.lock, myMini: t.team ? myMini(req, t.team.id) : null, chip: t.team ? require('../lib/fantasy-chip').state(req.app.locals.db, t.team, t.season) : null, chipAction: t.team ? '/fantasy-league/my-team/triple-captain' : null, errors: t.chipErrors || {} });
function myTeamPage(req, res, t, { values = null, errors = {} } = {}) {
  const players = require('../lib/fantasy-admin').pool(req.app.locals.db, t.season, t.prices);
  const v = values || (t.team ? { team_name: t.team.team_name, slots: t.team.picks.map((p) => p.name), captain: t.team.captain } : {});
  res.render('fantasy-my-team', { title: t.team ? 'Change my team' : 'Pick my team', active: 'fantasy', R: t.R, season: t.season, players, team: t.team, values: v, errors, myMini: t.team ? myMini(req, t.team.id) : null, chip: t.team ? require('../lib/fantasy-chip').state(req.app.locals.db, t.team, t.season) : null, chipAction: t.team ? '/fantasy-league/my-team/triple-captain' : null });
}
router.get('/fantasy-league/my-team', requireLogin, wrap((req, res) => {
  const t = memberTarget(req, res); if (!t) return;
  if (t.lock.locked && !t.team) return lockedPage(req, res, t); // no team after first tee: can’t enter
  if (t.lock.locked) return lockedPage(req, res, t); // squad locked; chip form still on this page
  myTeamPage(req, res, t);
}));
router.post('/fantasy-league/my-team', requireLogin, wrap((req, res) => {
  const t = memberTarget(req, res); if (!t) return;
  if (t.lock.locked) return lockedPage(req, res, t, 403); // enforced here, not just in the page
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin'); const { R, prices, season } = t;
  const body = { user_id: String(req.user.id), manager_name: t.team ? t.team.manager_name : '', team_name: req.body.team_name, picks: req.body.picks, captain: req.body.captain };
  const r = t.team ? FA.updateTeam(db, season, t.team.id, body, prices, R, { requireMember: true }) : FA.addTeam(db, season, body, prices, R, req.user.id, { requireMember: true });
  if (!r.ok) { res.status(422); return myTeamPage(req, res, t, { values: r.values, errors: r.errors }); }
  const desc = `${r.row.picks.map((p) => p.name).join(', ')}; captain ${r.row.captain}; £${r.row.cost}m`;
  if (t.team) q.audit(db, req.user.id, 'fantasy_member_edit_team', `${season}: team ${t.team.id} "${r.before.team_name}" -> "${r.row.team_name}" by its member; ${desc}`);
  else q.audit(db, req.user.id, 'fantasy_member_add_team', `${season}: team ${r.row.id} "${r.row.team_name}" (${r.row.manager_name}) by the member; ${desc}`);
  req.flash('ok', `${t.team ? 'Saved' : 'Entered'} “${r.row.team_name}” (£${r.row.cost}m, captain ${r.row.captain}). It’s live in the league.`);
  res.redirect('/fantasy-league#fl-my-team');
}));
router.post('/fantasy-league/my-team/triple-captain', requireLogin, wrap((req, res) => {
  const t = memberTarget(req, res); if (!t) return;
  const db = req.app.locals.db; const Chip = require('../lib/fantasy-chip');
  if (!t.team) { req.flash('err', 'Save your team first, then pick an event for the Triple Captain chip.'); return res.redirect('/fantasy-league/my-team'); }
  const r = Chip.setChip(db, t.team, t.season, req.body.triple_event_id);
  if (!r.ok) {
    res.status(422);
    if (t.lock.locked) return lockedPage(req, res, { ...t, chipErrors: r.errors }, 422);
    return myTeamPage(req, res, t, { errors: r.errors });
  }
  q.audit(db, req.user.id, 'fantasy_triple_captain', `${t.season}: team ${t.team.id} "${t.team.team_name}" by its member; ${r.cleared ? 'cleared' : 'set on ' + r.event.title}`);
  req.flash('ok', r.cleared ? 'Triple Captain chip cleared.' : `Triple Captain chip set for ${r.event.title}. Your captain will score ×3 that event.`);
  res.redirect('/fantasy-league/my-team');
}));
router.post('/fantasy-league/admin/teams/:id(\\d+)/delete', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FA = require('../lib/fantasy-admin'); const { season } = fantasyBase(req);
  const r = FA.removeTeam(db, season, Number(req.params.id));
  if (!r.ok) { req.flash('err', r.error); return res.redirect('/fantasy-league#fl-admin'); }
  q.audit(db, req.user.id, 'fantasy_remove_team', `${season}: "${r.row.team_name}" (${r.row.manager_name})`);
  req.flash('ok', `Removed team “${r.row.team_name}”.`); res.redirect('/fantasy-league#fl-admin');
}));

// ---- Fantasy League mini-leagues: run by an admin (create, rename, delete, put teams in by hand); tables are as public as the main table ----
const miniBack = (req, res, type, msg) => { req.flash(type, msg); res.redirect('/fantasy-league#fl-mini-admin'); };
router.post('/fantasy-league/admin/mini-leagues', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FM = require('../lib/fantasy-mini'); const { season } = fantasyBase(req);
  const r = FM.create(db, season, req.body.name, req.user.id);
  if (!r.ok) return miniBack(req, res, 'err', 'Mini-league not created: ' + r.error + '.');
  q.audit(db, req.user.id, 'fantasy_mini_create', `${season}: mini-league ${r.row.id} "${r.row.name}"`);
  miniBack(req, res, 'ok', `Created the mini-league “${r.row.name}”. Now put teams in it.`);
}));
router.post('/fantasy-league/admin/mini-leagues/assign', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FM = require('../lib/fantasy-mini'); const { season } = fantasyBase(req);
  const r = FM.assign(db, season, req.body.team_id, req.body.league_id);
  if (!r.ok) return miniBack(req, res, 'err', r.error);
  const what = !r.to ? `took “${r.team.team_name}” out of ${r.from.name}` : r.from ? `moved “${r.team.team_name}” from ${r.from.name} to ${r.to.name}` : `put “${r.team.team_name}” in ${r.to.name}`;
  q.audit(db, req.user.id, 'fantasy_mini_assign', `${season}: team ${r.team.id} ${r.from ? 'from ' + r.from.id : ''} ${r.to ? 'to ' + r.to.id : 'removed'}`.replace(/\s+/g, ' '));
  miniBack(req, res, 'ok', what.charAt(0).toUpperCase() + what.slice(1) + '.');
}));
router.post('/fantasy-league/admin/mini-leagues/:id(\\d+)/rename', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FM = require('../lib/fantasy-mini'); const { season } = fantasyBase(req);
  const r = FM.rename(db, season, req.params.id, req.body.name);
  if (!r.ok) return miniBack(req, res, 'err', 'Not renamed: ' + r.error + '.');
  q.audit(db, req.user.id, 'fantasy_mini_rename', `${season}: mini-league ${r.row.id} "${r.before.name}" -> "${r.row.name}"`);
  miniBack(req, res, 'ok', `Renamed “${r.before.name}” to “${r.row.name}”.`);
}));
router.post('/fantasy-league/admin/mini-leagues/:id(\\d+)/delete', faAdmin, wrap((req, res) => {
  const db = req.app.locals.db; const FM = require('../lib/fantasy-mini'); const { season } = fantasyBase(req);
  const r = FM.remove(db, season, req.params.id);
  if (!r.ok) return miniBack(req, res, 'err', r.error);
  q.audit(db, req.user.id, 'fantasy_mini_delete', `${season}: mini-league ${r.row.id} "${r.row.name}" (${r.teams} teams unassigned)`);
  miniBack(req, res, 'ok', `Deleted the mini-league “${r.row.name}”.` + (r.teams ? ` Its ${r.teams} team${r.teams === 1 ? ' is' : 's are'} unassigned again (the teams themselves are untouched).` : ''));
}));
router.get('/fantasy-league/mini-leagues/:id(\\d+)', wrap((req, res) => {
  const db = req.app.locals.db; const { season } = fantasyBase(req);
  const t = miniTables(req); const league = t.leagues.find((l) => l.id === Number(req.params.id));
  if (!league) return res.status(404).render('error', { title: 'Not found', code: 404, message: 'There’s no mini-league with that link. Try the Fantasy League page.' });
  const mine = req.user ? (db.prepare('SELECT id FROM fantasy_teams WHERE season=? AND user_id=?').get(season, req.user.id) || {}).id || null : null;
  res.render('fantasy-mini', { title: `${league.name} · Fantasy League ${season}`, active: 'fantasy', season, league, scored: t.scored, size: t.size, mine, others: t.leagues.filter((l) => l.id !== league.id).map((l) => ({ id: l.id, name: l.name })) });
}));

router.get('/rules', wrap((req, res) => {
  const cfg = Soc.parseSocietyHcp(req.settings.society_hcp);
  const rules = String(req.settings.rules_text || '').split(/\r?\n/).map((s) => s.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean);
  res.render('rules', { title: 'Rules', active: 'rules', rules, cfg, mode: req.settings.handicap_mode === 'whs' ? 'whs' : 'society' });
}));

module.exports = router;
