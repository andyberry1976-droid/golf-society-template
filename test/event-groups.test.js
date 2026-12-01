'use strict';
process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const users = require('../src/lib/users');
const Field = require('../src/lib/field');
const Groups = require('../src/lib/groups');
const { setSetting } = require('../src/db');
const { miniSociety, addEvent, startApp, Client } = require('./helpers');

function setup(n = 8) {
  const { db, season, course, ids } = miniSociety(Array.from({ length: n }, (_, i) => 10 + i));
  const adminId = users.createUser(db, { name: 'Admin', email: 'admin@t.example', passwordHash: users.hashPassword('password-123'), role: 'admin', index: 9, joinedOn: '2025-01-01' });
  const ev = addEvent(db, { season, course, title: 'Monthly medal', date: '2027-03-06' });
  return { db, season, course, ids, adminId, ev };
}

/** POST a form with repeated keys (e.g. several user_ids), which URLSearchParams(object) would join with commas. */
async function postFields(client, path, fields) {
  const form = new URLSearchParams();
  form.set('_csrf', await client.csrf());
  for (const [k, v] of Object.entries(fields)) {
    for (const item of (Array.isArray(v) ? v : [v])) form.append(k, String(item));
  }
  return client.req('POST', path, { form });
}

test('groups: create, optional tee time, assign players (auto-adds to the field), one group per player', () => {
  const { db, ids, ev, adminId } = setup();
  const a = Groups.create(db, ev, { teeTime: '10:24', userIds: [ids[0], ids[1]], actorId: adminId });
  assert.equal(a.position, 1);
  assert.equal(a.tee_time, '10:24');
  assert.ok(Field.inField(db, ev, ids[0]) && Field.inField(db, ev, ids[1]));
  const b = Groups.create(db, ev, { userIds: [ids[2], ids[3]] });
  assert.equal(b.position, 2);
  assert.equal(b.tee_time, null);
  let list = Groups.list(db, ev);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].players.map((p) => p.id), [ids[0], ids[1]]);
  assert.deepEqual(list[1].players.map((p) => p.id), [ids[2], ids[3]]);
  // moving Player 1 into group 2 takes them out of group 1
  Groups.update(db, ev, b.id, { userIds: [ids[0], ids[2], ids[3]] });
  list = Groups.list(db, ev);
  assert.deepEqual(list[0].players.map((p) => p.id), [ids[1]]);
  assert.deepEqual(list[1].players.map((p) => p.id), [ids[0], ids[2], ids[3]]);
  assert.equal(Groups.ungrouped(db, ev).length, 0); // only those four are in the field
});

test('groups: invalid tee time is rejected; empty tee time clears it; HH:MM:SS is accepted', () => {
  const { db, ev } = setup(2);
  assert.throws(() => Groups.create(db, ev, { teeTime: '25:00' }), (e) => e.code === 'INVALID');
  assert.equal(Groups.list(db, ev).length, 0);
  const g = Groups.create(db, ev, { teeTime: '09:30:00' });
  assert.equal(g.tee_time, '09:30');
  Groups.update(db, ev, g.id, { teeTime: '' });
  assert.equal(Groups.list(db, ev)[0].tee_time, null);
});

test('groups: reorder, delete (renumbers), and clear', () => {
  const { db, ids, ev } = setup(4);
  const g1 = Groups.create(db, ev, { userIds: [ids[0]] });
  const g2 = Groups.create(db, ev, { userIds: [ids[1]] });
  const g3 = Groups.create(db, ev, { userIds: [ids[2]] });
  Groups.move(db, ev, g3.id, 'up');
  let list = Groups.list(db, ev);
  assert.deepEqual(list.map((g) => g.id), [g1.id, g3.id, g2.id]);
  assert.deepEqual(list.map((g) => g.position), [1, 2, 3]);
  Groups.move(db, ev, g1.id, 'up'); // already first: no change
  assert.deepEqual(Groups.list(db, ev).map((g) => g.id), [g1.id, g3.id, g2.id]);
  Groups.remove(db, ev, g3.id);
  list = Groups.list(db, ev);
  assert.deepEqual(list.map((g) => g.id), [g1.id, g2.id]);
  assert.deepEqual(list.map((g) => g.position), [1, 2]);
  // player from the deleted group stays in the field, now ungrouped
  assert.ok(Field.inField(db, ev, ids[2]));
  assert.ok(Groups.ungrouped(db, ev).some((p) => p.id === ids[2]));
  Groups.clear(db, ev);
  assert.equal(Groups.list(db, ev).length, 0);
  assert.ok(Field.inField(db, ev, ids[0]), 'clearing groups does not remove the field');
});

test('groups: removing a player from the field also takes them out of their group', () => {
  const { db, ids, ev, adminId } = setup(3);
  const g = Groups.create(db, ev, { userIds: [ids[0], ids[1]], actorId: adminId });
  Field.remove(db, ev, ids[0]);
  const players = Groups.list(db, ev).find((x) => x.id === g.id).players.map((p) => p.id);
  assert.deepEqual(players, [ids[1]]);
  assert.ok(!Field.inField(db, ev, ids[0]));
});

test('HTTP: staff can create, edit, reorder, delete and clear groups; members and visitors are refused; CSRF required', async () => {
  const { db, ids, ev } = setup(8);
  Field.add(db, ev, ids.slice(0, 6), null);
  const app = await startApp(db);
  try {
    const admin = new Client(app.base); await admin.login('admin@t.example');
    const member = new Client(app.base); await member.login('p1@t.example');
    const visitor = new Client(app.base);

    const edit = await admin.get(`/admin/events/${ev}/edit`);
    assert.equal(edit.status, 200);
    assert.match(edit.text_, /id="groups"/);
    assert.match(edit.text_, /Add a group/);

    let r = await postFields(admin, `/admin/events/${ev}/groups`, { tee_time: '10:16', user_ids: [ids[0], ids[1]] });
    assert.equal(r.status, 302);
    r = await postFields(admin, `/admin/events/${ev}/groups`, { user_ids: [ids[2], ids[3]] });
    assert.equal(r.status, 302);
    let list = Groups.list(db, ev);
    assert.equal(list.length, 2);
    assert.equal(list[0].tee_time, '10:16');
    assert.deepEqual(list[0].players.map((p) => p.id), [ids[0], ids[1]]);
    const g1 = list[0].id, g2 = list[1].id;
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action='event_add_group'").get());

    r = await postFields(admin, `/admin/events/${ev}/groups/${g2}`, { tee_time: '10:24', user_ids: [ids[2], ids[3], ids[4]] });
    assert.equal(r.status, 302);
    list = Groups.list(db, ev);
    assert.equal(list[1].tee_time, '10:24');
    assert.deepEqual(list[1].players.map((p) => p.id), [ids[2], ids[3], ids[4]]);

    r = await admin.post(`/admin/events/${ev}/groups/${g2}/move`, { dir: 'up' });
    assert.equal(r.status, 302);
    assert.deepEqual(Groups.list(db, ev).map((g) => g.id), [g2, g1]);

    r = await admin.post(`/admin/events/${ev}/groups/${g1}/delete`, {});
    assert.equal(r.status, 302);
    list = Groups.list(db, ev);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, g2);
    assert.equal(list[0].position, 1);

    // member cannot change groups
    const before = Groups.list(db, ev).length;
    assert.equal((await member.post(`/admin/events/${ev}/groups`, { user_ids: String(ids[5]) })).status, 403);
    assert.equal((await member.post(`/admin/events/${ev}/groups/${g2}`, { user_ids: String(ids[5]) })).status, 403);
    assert.equal((await member.post(`/admin/events/${ev}/groups/${g2}/delete`, {})).status, 403);
    assert.equal((await member.post(`/admin/events/${ev}/groups/${g2}/move`, { dir: 'up' })).status, 403);
    assert.equal((await member.post(`/admin/events/${ev}/groups/clear`, {})).status, 403);
    assert.equal(Groups.list(db, ev).length, before);

    // visitor is asked to log in
    const anon = await visitor.post(`/admin/events/${ev}/groups`, { user_ids: String(ids[5]) });
    assert.equal(anon.status, 302);
    assert.match(anon.headers.get('location') || '', /\/login/);
    assert.equal(Groups.list(db, ev).length, before);

    // CSRF is required
    const bad = await admin.req('POST', `/admin/events/${ev}/groups/clear`, { form: { _csrf: 'nope' } });
    assert.equal(bad.status, 403);
    assert.equal(Groups.list(db, ev).length, before);

    r = await admin.post(`/admin/events/${ev}/groups/clear`, {});
    assert.equal(r.status, 302);
    assert.equal(Groups.list(db, ev).length, 0);
    assert.ok(Field.inField(db, ev, ids[2]), 'clear keeps the field');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action='event_clear_groups'").get());
  } finally { await app.close(); }
});

test('HTTP: playing groups render on the event page; members-only hides them from visitors', async () => {
  const { db, ids, ev, adminId } = setup(8);
  Groups.create(db, ev, { teeTime: '10:24', userIds: [ids[0], ids[1], ids[2], ids[3]], actorId: adminId });
  Groups.create(db, ev, { teeTime: '10:32', userIds: [ids[4], ids[5], ids[6], ids[7]], actorId: adminId });
  const app = await startApp(db);
  try {
    const page = await new Client(app.base).get(`/events/${ev}`);
    assert.equal(page.status, 200);
    assert.match(page.text_, /id="playing-groups"/);
    assert.match(page.text_, /Playing groups/);
    assert.match(page.text_, /Group 1/);
    assert.match(page.text_, /Group 2/);
    assert.match(page.text_, /Tee 10:24/);
    assert.match(page.text_, /Tee 10:32/);
    assert.match(page.text_, /Player 1/);
    assert.match(page.text_, /Player 8/);
    // still the public event title
    assert.match(page.text_, /Monthly medal/);

    setSetting(db, 'members_only', '1');
    const locked = await new Client(app.base).get(`/events/${ev}`);
    assert.equal(locked.status, 302);
    assert.match(locked.headers.get('location') || '', /\/login/);

    const member = new Client(app.base); await member.login('p1@t.example');
    const allowed = await member.get(`/events/${ev}`);
    assert.equal(allowed.status, 200);
    assert.match(allowed.text_, /Group 1/);
    assert.match(allowed.text_, /Player 1/);
  } finally { await app.close(); }
});

test('groups: unknown event or group is 404 for staff; leftover groups go when the event is deleted', async () => {
  const { db, ev, ids, adminId } = setup(2);
  const g = Groups.create(db, ev, { userIds: [ids[0]], actorId: adminId });
  const app = await startApp(db);
  try {
    const admin = new Client(app.base); await admin.login('admin@t.example');
    assert.equal((await admin.post(`/admin/events/99999/groups`, { user_ids: String(ids[0]) })).status, 404);
    assert.equal((await admin.post(`/admin/events/${ev}/groups/99999`, { user_ids: String(ids[0]) })).status, 404);
    assert.equal((await admin.post(`/admin/events/${ev}/groups/99999/delete`, {})).status, 404);
  } finally { await app.close(); }
  db.prepare('DELETE FROM events WHERE id=?').run(ev);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM event_groups WHERE event_id=?').get(ev).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM event_group_members WHERE event_id=?').get(ev).n, 0);
  assert.ok(g.id);
});

test('HTTP: odds sit next to players in the Playing list, then in groups once drawn; no standalone odds section', async () => {
  const { db, season, course, ids, ev, adminId } = setup(8);
  setSetting(db, 'feature_rsvp', '0');
  const past = addEvent(db, { season, course, title: 'Earlier medal', date: '2026-10-03', status: 'completed' });
  Field.add(db, past, ids, adminId);
  require('../src/lib/results').saveResults(db, past, ids.map((u, i) => ({ user_id: u, stableford: 40 - i })));
  Field.add(db, ev, ids, adminId);
  const O = require('../src/lib/odds');
  const event = db.prepare('SELECT * FROM events WHERE id=?').get(ev);
  const priced = O.compute(db, event);
  assert.ok(priced && priced.players.length === 8);

  const app = await startApp(db);
  try {
    let page = await new Client(app.base).get(`/events/${ev}`);
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.text_, /id="odds-h"|id="bookie-odds"|id="playing-groups"/);
    assert.match(page.text_, /odds-pill/);
    assert.match(page.text_, /For fun only · no betting/);
    assert.match(page.text_, /id="event-odds"/);
    for (const p of priced.players) {
      assert.match(page.text_, new RegExp(p.name));
      const nameAt = page.text_.indexOf(p.name);
      const priceAt = page.text_.indexOf(p.odds, nameAt);
      assert.ok(nameAt >= 0 && priceAt > nameAt && priceAt - nameAt < 600, 'odds for ' + p.name + ' sit next to their name in the Playing list');
    }

    Groups.create(db, ev, { userIds: ids.slice(0, 4), actorId: adminId });
    Groups.create(db, ev, { userIds: ids.slice(4), actorId: adminId });
    page = await new Client(app.base).get(`/events/${ev}`);
    assert.match(page.text_, /id="playing-groups"/);
    assert.doesNotMatch(page.text_, /id="odds-h"|id="bookie-odds"/);
    const groupsHtml = page.text_.split('id="playing-groups"')[1].split('id="go-h"')[0];
    assert.match(groupsHtml, /odds-pill/);
    assert.match(groupsHtml, /For fun only · no betting/);
    for (const p of priced.players) {
      const nameAt = groupsHtml.indexOf(p.name);
      const priceAt = groupsHtml.indexOf(p.odds, nameAt);
      assert.ok(nameAt >= 0 && priceAt > nameAt && priceAt - nameAt < 600, 'odds for ' + p.name + ' sit in their group');
    }
    const listHtml = (page.text_.split('id="go-h"')[1] || '');
    assert.doesNotMatch(listHtml, /odds-pill/);
  } finally { await app.close(); }
});
