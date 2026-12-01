'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Field = require('../src/lib/field');
const Groups = require('../src/lib/groups');
const { setSetting } = require('../src/db');
const { miniSociety, addEvent, startApp, Client } = require('./helpers');

const LONG_NOTES = [
  'Breakfast at 9:30. Last Order of Merit round of the year.',
  'Player 1 leads on 253 from seven rounds, one ahead of Player 2 (252), with Player 3 third on 246.',
  'Best seven count, so a new score only helps if it beats your lowest keeper.',
  'Top three pays £150, £70 and £40. Get the breakfast down you. This one has a bit of needle in it.'
].join('\n\n');
const LONG_PHRASE = 'This one has a bit of needle in it';
const SHORT_NOTES = '9:00 full English breakfast. No junior rate.';

function setup() {
  const { db, season, course, ids } = miniSociety([10, 15, 20, 25]);
  setSetting(db, 'feature_rsvp', '0');
  const longEv = addEvent(db, { season, course, title: 'December Stableford', date: '2027-03-06' });
  const shortEv = addEvent(db, { season, course, title: 'January Stableford', date: '2027-04-10' });
  db.prepare('UPDATE events SET notes=?, tee_time=? WHERE id=?').run(LONG_NOTES, '10:24', longEv);
  db.prepare('UPDATE events SET notes=?, tee_time=? WHERE id=?').run(SHORT_NOTES, '09:00', shortEv);
  return { db, season, course, ids, longEv, shortEv };
}

function cardHtml(page, eventId) {
  const re = new RegExp(`<article class="ev"[^>]*aria-labelledby="evh${eventId}"[\\s\\S]*?</article>`);
  const m = page.match(re);
  assert.ok(m, 'expected event card ' + eventId);
  return m[0];
}

function btnIndex(card, eventId) {
  const re = new RegExp(`<a class="btn[^"]*" href="/events/${eventId}">`);
  const m = card.match(re);
  assert.ok(m, 'expected details button for event ' + eventId);
  return m.index;
}

test('events index and home: long write-up sits below See details; short notes stay visible', async () => {
  const { db, longEv, shortEv } = setup();
  const app = await startApp(db);
  try {
    for (const path of ['/events', '/']) {
      const page = await new Client(app.base).get(path);
      assert.equal(page.status, 200, path);
      const longCard = cardHtml(page.text_, longEv);
      const shortCard = cardHtml(page.text_, shortEv);

      const longBtn = btnIndex(longCard, longEv);
      assert.match(longCard, /See details/);
      assert.match(longCard, /<details class="ev-notes">/);
      assert.match(longCard, new RegExp(LONG_PHRASE));
      const detailsAt = longCard.indexOf('<details class="ev-notes">');
      const phraseAt = longCard.indexOf(LONG_PHRASE);
      assert.ok(longBtn < detailsAt, path + ': See details comes before the collapsed write-up');
      assert.ok(detailsAt < phraseAt, path + ': long write-up is inside the collapsed small print');
      assert.ok(longCard.indexOf('December Stableford') < longBtn, path + ': title stays above the button');
      assert.ok(longCard.indexOf('10:24') < longBtn, path + ': tee time stays above the button');

      const shortBtn = btnIndex(shortCard, shortEv);
      assert.doesNotMatch(shortCard, /<details/);
      assert.match(shortCard, /The small print/);
      assert.match(shortCard, /9:00 full English breakfast/);
      assert.ok(shortBtn < shortCard.indexOf(SHORT_NOTES), path + ': short notes sit below the button');
    }
  } finally { await app.close(); }
});

test('event page: playing groups sit above the long notes in The details', async () => {
  const { db, ids, longEv } = setup();
  const adminId = db.prepare("SELECT id FROM users WHERE email='p1@t.example'").get().id;
  Field.add(db, longEv, ids, adminId);
  Groups.create(db, longEv, { teeTime: '10:24', userIds: ids.slice(0, 2), actorId: adminId });
  Groups.create(db, longEv, { teeTime: '10:32', userIds: ids.slice(2), actorId: adminId });
  const app = await startApp(db);
  try {
    const page = await new Client(app.base).get(`/events/${longEv}`);
    assert.equal(page.status, 200);
    assert.match(page.text_, /id="playing-groups"/);
    assert.match(page.text_, /The details/);
    assert.match(page.text_, new RegExp(LONG_PHRASE));
    const groupsAt = page.text_.indexOf('id="playing-groups"');
    const detailsAt = page.text_.indexOf('id="det-h"');
    const notesAt = page.text_.indexOf(LONG_PHRASE);
    assert.ok(groupsAt >= 0 && groupsAt < detailsAt, 'playing groups come before The details');
    assert.ok(detailsAt < notesAt, 'full notes stay in The details, under the groups');
  } finally { await app.close(); }
});
