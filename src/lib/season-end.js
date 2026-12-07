'use strict';
/**
 * End-of-season extras, all off unless the site config turns them on:
 *   rules.season_end_cuts: [{ "category": "Order of Merit", "cut": 2 }, …]
 *     An admin action on a closed season cuts each named roll-of-honour winner's handicap for that season.
 *     Stored as handicap adjustments (index now − cut) tagged with a marker, so it runs once and can be undone.
 *   rules.fedex.season_honour: true (or a season year, e.g. 2027 = from the season with that year on)
 *     Closing a season adds the FedEx Cup leader to the roll of honour (unless one was entered by hand).
 */
const tag = (seasonId) => `[season-end ${seasonId}] `;

function cutsConfig(site) {
  const c = site && site.rules && site.rules.season_end_cuts;
  return Array.isArray(c) ? c.filter((x) => x && x.category && Number(x.cut) > 0).map((x) => ({ category: String(x.category), cut: Number(x.cut) })) : [];
}

/** What the cuts would be for a season: [{ user_id, name, category, cut }] (one row per honour). */
function planCuts(db, site, seasonId) {
  const s = db.prepare('SELECT * FROM seasons WHERE id=?').get(seasonId);
  if (!s) return [];
  const out = [];
  for (const c of cutsConfig(site)) {
    const rows = db.prepare(`SELECT h.user_id, u.name FROM honours h JOIN honour_categories hc ON hc.id=h.category_id JOIN users u ON u.id=h.user_id
      WHERE hc.name=? AND h.user_id IS NOT NULL AND (h.season_id=? OR (h.season_id IS NULL AND h.year=?))`).all(c.category, s.id, s.year);
    for (const r of rows) out.push({ user_id: r.user_id, name: r.name, category: c.category, cut: c.cut });
  }
  return out;
}

const applied = (db, seasonId) => db.prepare('SELECT COUNT(*) n FROM handicap_adjustments WHERE note LIKE ?').get(tag(seasonId) + '%').n > 0;

/** Apply once: each winner's index (now) minus the total of their cuts. Returns the rows applied. */
function applyCuts(db, site, seasonId, { actorId = null, today } = {}) {
  if (applied(db, seasonId)) return { already: true, rows: [] };
  const plan = planCuts(db, site, seasonId);
  const by = new Map();
  for (const p of plan) { if (!by.has(p.user_id)) by.set(p.user_id, { ...p, cut: 0, cats: [] }); const o = by.get(p.user_id); o.cut += p.cut; o.cats.push(`${p.category} −${p.cut}`); }
  const ins = db.prepare("INSERT INTO handicap_adjustments(user_id,effective_on,index_value,kind,note,created_by) VALUES (?,?,?,'manual',?,?)");
  db.transaction(() => {
    for (const o of by.values()) {
      const u = db.prepare('SELECT handicap_index FROM users WHERE id=?').get(o.user_id);
      if (!u || u.handicap_index == null) continue;
      ins.run(o.user_id, today, Math.max(-10, Math.round((u.handicap_index - o.cut) * 10) / 10), `${tag(seasonId)}End of season: ${o.cats.join(', ')}`, actorId);
    }
    require('./engine').recomputeAll(db);
  })();
  return { already: false, rows: [...by.values()] };
}

function undoCuts(db, seasonId) {
  let n = 0;
  db.transaction(() => { n = db.prepare('DELETE FROM handicap_adjustments WHERE note LIKE ?').run(tag(seasonId) + '%').changes; require('./engine').recomputeAll(db); })();
  return n;
}

/** Called from syncHonours: FedEx Cup leader of each closed season, when the site asks for it. */
function fedexHonours(db, ins) {
  let site = null; try { site = require('../site').load(); } catch { return; }
  if (!(site && site.rules && site.rules.fedex && site.rules.fedex.season_honour)) return;
  const cat = db.prepare("SELECT id FROM honour_categories WHERE name='FedEx Cup'").get();
  if (!cat) return;
  const comps = require('./comps');
  const from = typeof site.rules.fedex.season_honour === 'number' ? site.rules.fedex.season_honour : -Infinity;
  for (const s of db.prepare("SELECT * FROM seasons WHERE status='closed'").all()) {
    if (s.year < from) continue;
    if (db.prepare("SELECT 1 FROM honours WHERE category_id=? AND source='manual' AND (season_id=? OR year=?)").get(cat.id, s.id, s.year)) continue;
    const t = comps.compTable(db, 'fedex', s.id);
    const top = t.rows.filter((r) => r.rank === 1 && r.total > 0);
    for (const w of top) ins.run(cat.id, s.year, w.user_id, null, `${w.total} FedEx pts${top.length > 1 ? ' (tie)' : ''}`, null, s.id);
  }
}

module.exports = { cutsConfig, planCuts, applyCuts, undoCuts, applied, fedexHonours };
