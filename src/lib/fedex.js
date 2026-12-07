'use strict';
/**
 * FedEx Cup points. By default the top 10 at an event score 10..1 (entered by hand or filled from positions).
 * A site can instead configure graded points tables in sites/<slug>/site.config.json:
 *   "rules": { "fedex": {
 *     "auto": true,                      // fill FedEx points from finishing positions whenever results are saved
 *     "ties": "split",                   // "same" (each tied player gets the place's points) or "split" (average of the places covered)
 *     "default_grade": "normal",
 *     "grades": { "normal": { "label": "Normal", "points": [500, 300, 190, ...] }, "major": { ... } } } }
 * Each event picks its grade (Admin → event form). Without "rules.fedex" nothing changes.
 */
const Soc = require('./society');

function scheme(site) {
  let s = site;
  if (s === undefined) { try { s = require('../site').load(); } catch { s = null; } }
  const f = s && s.rules && s.rules.fedex;
  if (!f || !f.grades || !Object.keys(f.grades).length) return null;
  const grades = {};
  for (const [k, g] of Object.entries(f.grades)) grades[k] = { key: k, label: g.label || k, points: (g.points || []).map((n) => Math.max(0, Number(n) || 0)) };
  const def = f.default_grade && grades[f.default_grade] ? f.default_grade : Object.keys(grades)[0];
  return { auto: !!f.auto, ties: f.ties === 'split' ? 'split' : 'same', defaultGrade: def, grades, max: Math.max(...Object.values(grades).flatMap((g) => g.points), 10) };
}

const gradeOf = (sc, ev) => (sc && ev && ev.fedex_grade && sc.grades[ev.fedex_grade] ? ev.fedex_grade : sc ? sc.defaultGrade : null);

/** [[user_id, points]] for an event from its finishing positions. */
function fromPositions(db, eventId, sc = scheme()) {
  const rows = db.prepare('SELECT user_id, position FROM results WHERE event_id=? AND position IS NOT NULL').all(eventId);
  if (!sc) return rows.map((r) => [r.user_id, Soc.fedexPoints(r.position)]).filter((x) => x[1] > 0);
  const ev = db.prepare('SELECT * FROM events WHERE id=?').get(eventId);
  const table = sc.grades[gradeOf(sc, ev)].points;
  const at = (pos) => table[pos - 1] || 0;
  const tied = new Map(); for (const r of rows) tied.set(r.position, (tied.get(r.position) || 0) + 1);
  return rows.map((r) => {
    const n = tied.get(r.position);
    if (sc.ties === 'split' && n > 1) { let sum = 0; for (let p = r.position; p < r.position + n; p++) sum += at(p); return [r.user_id, Math.round(sum / n)]; }
    return [r.user_id, at(r.position)];
  }).filter((x) => x[1] > 0);
}

/** One-line description for pages. */
function describe(sc) {
  if (!sc) return 'The top 10 at every event score points: 1st 10, 2nd 9, 3rd 8 … 10th 1. Ties share the place.';
  const g = Object.values(sc.grades).map((x) => `${x.label} ${x.points[0] || 0}`).join(', ');
  return `The top ${Math.max(...Object.values(sc.grades).map((x) => x.points.length))} at every event score points, more for bigger events. Winner: ${g}.`;
}

module.exports = { scheme, fromPositions, gradeOf, describe };
