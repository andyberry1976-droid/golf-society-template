'use strict';
/**
 * One-off Triple Captain chip: each manager picks one event in the season, before that
 * event's first tee time. Their captain scores x3 instead of x2 for that event only.
 * After the chosen event has teed off the chip is spent and cannot be moved or reused.
 */
const Lock = require('./fantasy-lock');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Europe/London start instant of an event: tee time, or 00:00 on the day if none. */
function eventStart(ev) {
  const t = String((ev && ev.tee_time) || '').trim();
  const date = ev && ev.event_date;
  if (!DATE_RE.test(date || '')) return null;
  return `${date}T${TIME_RE.test(t) ? t : '00:00'}`;
}

function seasonEvents(db, season) {
  return db.prepare(`SELECT e.id, e.title, e.event_date, e.tee_time, e.status FROM events e JOIN seasons s ON s.id=e.season_id
    WHERE s.year=? AND e.status<>'cancelled' ORDER BY e.event_date, e.id`).all(season);
}

function eventById(db, season, id) {
  return seasonEvents(db, season).find((e) => e.id === Number(id)) || null;
}

/**
 * Chip state for a team.
 * spent: the chosen event has already teed off (chip is used and locked).
 * options: events that can still be selected (start still in the future), plus a clear option when not spent.
 */
function state(db, team, season, now = Lock.londonNow()) {
  const events = seasonEvents(db, season);
  const ev = team && team.triple_event_id ? (events.find((e) => e.id === team.triple_event_id) || eventById(db, season, team.triple_event_id)) : null;
  const start = ev ? eventStart(ev) : null;
  const spent = !!(ev && start && now >= start);
  const options = events.filter((e) => {
    const at = eventStart(e);
    return at && now < at;
  });
  const canChange = !spent;
  const label = ev
    ? (spent
      ? `Triple Captain used on ${ev.title}${start && Lock.fmt(start) ? ` (${Lock.fmt(start)} UK time)` : ''}. Your captain scored triple that event.`
      : `Triple Captain set for ${ev.title}${start && Lock.fmt(start) ? `, ${Lock.fmt(start)} UK time` : ''}. You can change this until that tee time.`)
    : (options.length
      ? 'You have a one-off Triple Captain chip. Pick one event before its first tee time: your captain scores ×3 instead of ×2 that event.'
      : 'The Triple Captain chip was not used this season.');
  return {
    event: ev || null,
    eventId: ev ? ev.id : null,
    setAt: team && team.triple_set_at ? team.triple_set_at : null,
    spent,
    pending: !!(ev && !spent),
    canChange,
    options,
    label,
    usedLabel: ev ? `${ev.title}` : null,
  };
}

/** Captain's points multiplier for an event (3 if this team's chip was committed to it before the tee time, else 2 for the captain, 1 for others). */
function captainMult(team, ev, nowStart) {
  if (!team || !ev || !team.triple_event_id) return 2;
  if (Number(team.triple_event_id) !== Number(ev.id)) return 2;
  const start = nowStart || eventStart(ev);
  const setAt = team.triple_set_at;
  if (setAt && start && setAt >= start) return 2; // set too late: does not count
  return 3;
}

/**
 * Set, change or clear the chip. eventId empty/0 clears it (only if not yet spent).
 * Returns { ok, errors, state, values }.
 */
function setChip(db, team, season, eventId, now = Lock.londonNow()) {
  if (!team || !team.id) return { ok: false, errors: { triple: 'Save your team first, then pick an event for the Triple Captain chip.' }, values: { triple_event_id: String(eventId || '') } };
  const cur = state(db, team, season, now);
  const raw = eventId == null || eventId === '' ? '' : String(eventId).trim();
  const values = { triple_event_id: raw };
  if (cur.spent) {
    return { ok: false, errors: { triple: `The Triple Captain chip is already used on ${cur.usedLabel} and can’t be moved.` }, values, state: cur };
  }
  if (raw === '' || raw === '0') {
    db.prepare('UPDATE fantasy_teams SET triple_event_id=NULL, triple_set_at=NULL WHERE id=?').run(team.id);
    const next = { ...team, triple_event_id: null, triple_set_at: null };
    return { ok: true, cleared: true, state: state(db, next, season, now), values };
  }
  const ev = eventById(db, season, raw);
  if (!ev) return { ok: false, errors: { triple: 'Pick an event from the list.' }, values, state: cur };
  const start = eventStart(ev);
  if (!start || now >= start) {
    return { ok: false, errors: { triple: `${ev.title} has already teed off, so you can’t use the Triple Captain chip on it.` }, values, state: cur };
  }
  db.prepare('UPDATE fantasy_teams SET triple_event_id=?, triple_set_at=? WHERE id=?').run(ev.id, now, team.id);
  const next = { ...team, triple_event_id: ev.id, triple_set_at: now };
  return { ok: true, state: state(db, next, season, now), values, event: ev };
}

module.exports = { eventStart, seasonEvents, state, captainMult, setChip };
