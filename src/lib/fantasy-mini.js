'use strict';
/**
 * Fantasy League mini-leagues (admin-run). An admin creates leagues for a season, names them and puts
 * teams in them by hand (no draw). A team is in at most one mini-league (UNIQUE team_id in the DB, checked
 * here too). Leagues are normally SIZE teams but any size is allowed. Each mini-league table uses the
 * same season points as the main table (fantasy.monthly: captain double, squad at each event's tee time).
 */
const SIZE = 4;
const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ');

const getLeague = (db, season, id) => db.prepare('SELECT * FROM fantasy_mini_leagues WHERE id=? AND season=?').get(Number(id) || 0, season) || null;

/** All leagues for a season (name order) with their team ids: [{id, name, teamIds:[...]}]. */
function leagues(db, season) {
  const ls = db.prepare('SELECT * FROM fantasy_mini_leagues WHERE season=? ORDER BY name COLLATE NOCASE, id').all(season);
  const m = db.prepare('SELECT team_id FROM fantasy_mini_league_teams WHERE league_id=? ORDER BY team_id');
  return ls.map((l) => ({ ...l, teamIds: m.all(l.id).map((r) => r.team_id) }));
}

function checkName(db, season, raw, self = 0) {
  const name = norm(raw);
  if (name.length < 1 || name.length > 40) return { error: 'Name must be 1–40 characters' };
  const dup = db.prepare('SELECT id FROM fantasy_mini_leagues WHERE season=? AND name=? COLLATE NOCASE AND id<>?').get(season, name, self);
  if (dup) return { error: `There’s already a mini-league called “${name}”` };
  return { name };
}

function create(db, season, rawName, by = null) {
  const c = checkName(db, season, rawName); if (c.error) return { ok: false, error: c.error };
  const info = db.prepare('INSERT INTO fantasy_mini_leagues(season,name,created_by) VALUES (?,?,?)').run(season, c.name, by);
  return { ok: true, row: getLeague(db, season, info.lastInsertRowid) };
}

function rename(db, season, id, rawName) {
  const l = getLeague(db, season, id); if (!l) return { ok: false, missing: true, error: 'No such mini-league.' };
  const c = checkName(db, season, rawName, l.id); if (c.error) return { ok: false, error: c.error };
  db.prepare('UPDATE fantasy_mini_leagues SET name=? WHERE id=?').run(c.name, l.id);
  return { ok: true, before: l, row: { ...l, name: c.name } };
}

/** Delete a league; its teams go back to unassigned (the teams themselves are untouched). */
function remove(db, season, id) {
  const l = getLeague(db, season, id); if (!l) return { ok: false, missing: true, error: 'No such mini-league.' };
  const n = db.prepare('SELECT COUNT(*) n FROM fantasy_mini_league_teams WHERE league_id=?').get(l.id).n;
  db.transaction(() => { db.prepare('DELETE FROM fantasy_mini_league_teams WHERE league_id=?').run(l.id); db.prepare('DELETE FROM fantasy_mini_leagues WHERE id=?').run(l.id); })();
  return { ok: true, row: l, teams: n };
}

const leagueOfTeam = (db, teamId) => db.prepare('SELECT l.* FROM fantasy_mini_league_teams m JOIN fantasy_mini_leagues l ON l.id=m.league_id WHERE m.team_id=?').get(Number(teamId) || 0) || null;

/**
 * Put a team in a league, move it from another league, or (leagueId empty/0) take it out of its league.
 * Both must belong to the season. Returns { ok, error, team, from, to }.
 */
function assign(db, season, teamId, leagueId) {
  const team = db.prepare('SELECT id, team_name, manager_name FROM fantasy_teams WHERE id=? AND season=?').get(Number(teamId) || 0, season);
  if (!team) return { ok: false, error: 'No such team.' };
  const from = leagueOfTeam(db, team.id);
  const want = String(leagueId == null ? '' : leagueId).trim();
  if (want === '' || want === '0') {
    if (!from) return { ok: false, error: `${team.team_name} isn’t in a mini-league.` };
    db.prepare('DELETE FROM fantasy_mini_league_teams WHERE team_id=?').run(team.id);
    return { ok: true, team, from, to: null };
  }
  const to = /^\d+$/.test(want) ? getLeague(db, season, want) : null;
  if (!to) return { ok: false, error: 'No such mini-league.' };
  if (from && from.id === to.id) return { ok: false, error: `${team.team_name} is already in ${to.name}.` };
  // one league per team: the UNIQUE team_id makes this a move, never a second membership
  db.prepare(`INSERT INTO fantasy_mini_league_teams(league_id, team_id) VALUES (?,?)
    ON CONFLICT(team_id) DO UPDATE SET league_id=excluded.league_id, added_at=datetime('now')`).run(to.id, team.id);
  return { ok: true, team, from, to };
}

/** Rank a subset of the main table's rows (same totals, ties share a place). */
function rank(rows) {
  const out = rows.slice().sort((a, b) => b.total - a.total || a.team.team_name.localeCompare(b.team.team_name)).map((g) => ({ team: g.team, total: g.total }));
  out.forEach((g, i) => { g.pos = i && out[i - 1].total === g.total ? out[i - 1].pos : i + 1; });
  out.forEach((g, i) => { g.tied = out.some((o, j) => j !== i && o.pos === g.pos); });
  return out;
}

/**
 * Mini-league tables for a season. teams = fantasy-admin.teams(); ml = fantasy.monthly() for those teams (or null).
 * Returns { scored, size, leagues:[{id, name, count, warn, rows:[{pos, tied, total, team}]}], unassigned:[team] }.
 */
function tables(db, season, teams, ml) {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const grid = new Map(((ml && ml.grid) || []).map((g) => [g.team.id, g]));
  const ls = leagues(db, season).map((l) => {
    const rows = rank(l.teamIds.filter((id) => byId.has(id)).map((id) => grid.get(id) || { team: byId.get(id), total: 0 }));
    return { id: l.id, name: l.name, count: rows.length, warn: rows.length !== SIZE, rows };
  });
  const placed = new Set(ls.flatMap((l) => l.rows.map((r) => r.team.id)));
  return { scored: !!(ml && ml.scored), size: SIZE, leagues: ls, unassigned: teams.filter((t) => !placed.has(t.id)) };
}

/** The league a given team is in, as a table (or null). */
const forTeam = (t, teamId) => (teamId ? t.leagues.find((l) => l.rows.some((r) => r.team.id === teamId)) || null : null);

module.exports = { SIZE, leagues, getLeague, create, rename, remove, assign, leagueOfTeam, tables, forTeam, rank };
