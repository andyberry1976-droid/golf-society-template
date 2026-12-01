'use strict';
/**
 * Playing groups / tee sheet for an event. Admin or captain sets groups and an optional
 * tee time on each; a player is in at most one group per event. Being put in a group
 * also puts them in the event field.
 */
const Field = require('./field');

function list(db, eventId) {
  const groups = db.prepare('SELECT id, event_id, position, tee_time FROM event_groups WHERE event_id=? ORDER BY position, id').all(eventId);
  const members = db.prepare(`SELECT m.group_id, m.user_id, m.position, u.name, u.nickname, u.handicap_index, u.status
    FROM event_group_members m JOIN users u ON u.id=m.user_id
    WHERE m.event_id=? ORDER BY m.position, u.name`).all(eventId);
  const byG = new Map(groups.map((g) => [g.id, { ...g, players: [] }]));
  for (const m of members) {
    const g = byG.get(m.group_id);
    if (g) g.players.push({ id: m.user_id, name: m.name, nickname: m.nickname, handicap_index: m.handicap_index, status: m.status, position: m.position });
  }
  return groups.map((g) => byG.get(g.id));
}

function ungrouped(db, eventId) {
  const inGroup = new Set(db.prepare('SELECT user_id FROM event_group_members WHERE event_id=?').all(eventId).map((r) => r.user_id));
  return Field.list(db, eventId).filter((p) => !inGroup.has(p.id));
}

function parseTeeTime(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!m) {
    const err = new Error('Tee time must be a time like 09:30');
    err.code = 'INVALID';
    throw err;
  }
  return `${m[1]}:${m[2]}`;
}

function parseIds(raw) {
  return [...new Set((Array.isArray(raw) ? raw : (raw != null && raw !== '' ? [raw] : [])).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
}

function getGroup(db, eventId, groupId) {
  const g = db.prepare('SELECT * FROM event_groups WHERE id=? AND event_id=?').get(groupId, eventId);
  if (!g) {
    const err = new Error('No such group');
    err.code = 'NOTFOUND';
    throw err;
  }
  return g;
}

function nextPosition(db, eventId) {
  return db.prepare('SELECT COALESCE(MAX(position), 0) n FROM event_groups WHERE event_id=?').get(eventId).n + 1;
}

function renumber(db, eventId) {
  const rows = db.prepare('SELECT id FROM event_groups WHERE event_id=? ORDER BY position, id').all(eventId);
  const upd = db.prepare('UPDATE event_groups SET position=? WHERE id=?');
  rows.forEach((r, i) => upd.run(i + 1, r.id));
}

function setMembers(db, eventId, groupId, userIds, actorId) {
  if (userIds.length) Field.add(db, eventId, userIds, actorId);
  db.prepare('DELETE FROM event_group_members WHERE group_id=?').run(groupId);
  if (userIds.length) {
    db.prepare(`DELETE FROM event_group_members WHERE event_id=? AND user_id IN (${userIds.map(() => '?').join(',')})`).run(eventId, ...userIds);
  }
  const ins = db.prepare('INSERT INTO event_group_members(event_id, group_id, user_id, position) VALUES (?,?,?,?)');
  userIds.forEach((uid, i) => ins.run(eventId, groupId, uid, i + 1));
}

function create(db, eventId, { teeTime, userIds, actorId } = {}) {
  const tee = parseTeeTime(teeTime);
  const ids = parseIds(userIds);
  return db.transaction(() => {
    const position = nextPosition(db, eventId);
    const id = db.prepare('INSERT INTO event_groups(event_id, position, tee_time) VALUES (?,?,?)').run(eventId, position, tee).lastInsertRowid;
    setMembers(db, eventId, id, ids, actorId);
    return { id, position, tee_time: tee };
  })();
}

function update(db, eventId, groupId, { teeTime, userIds, actorId } = {}) {
  getGroup(db, eventId, groupId);
  db.transaction(() => {
    if (teeTime !== undefined) db.prepare('UPDATE event_groups SET tee_time=? WHERE id=?').run(parseTeeTime(teeTime), groupId);
    if (userIds !== undefined) setMembers(db, eventId, groupId, parseIds(userIds), actorId);
  })();
}

function remove(db, eventId, groupId) {
  const g = getGroup(db, eventId, groupId);
  db.transaction(() => {
    db.prepare('DELETE FROM event_group_members WHERE group_id=?').run(groupId);
    db.prepare('DELETE FROM event_groups WHERE id=?').run(groupId);
    renumber(db, eventId);
  })();
  return g;
}

function move(db, eventId, groupId, dir) {
  getGroup(db, eventId, groupId);
  db.transaction(() => {
    const rows = db.prepare('SELECT id, position FROM event_groups WHERE event_id=? ORDER BY position, id').all(eventId);
    const i = rows.findIndex((r) => r.id === groupId);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= rows.length) return;
    db.prepare('UPDATE event_groups SET position=? WHERE id=?').run(rows[j].position, rows[i].id);
    db.prepare('UPDATE event_groups SET position=? WHERE id=?').run(rows[i].position, rows[j].id);
    renumber(db, eventId);
  })();
}

function clear(db, eventId) {
  db.transaction(() => {
    db.prepare('DELETE FROM event_group_members WHERE event_id=?').run(eventId);
    db.prepare('DELETE FROM event_groups WHERE event_id=?').run(eventId);
  })();
}

function ungroupUser(db, eventId, userId) {
  db.prepare('DELETE FROM event_group_members WHERE event_id=? AND user_id=?').run(eventId, userId);
}

module.exports = { list, ungrouped, create, update, remove, move, clear, ungroupUser, parseTeeTime, parseIds, getGroup };
