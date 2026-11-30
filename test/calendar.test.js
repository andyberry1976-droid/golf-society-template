'use strict';
process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setSetting } = require('../src/db');
const cal = require('../src/lib/calendar');
const { miniSociety, startApp, Client } = require('./helpers');

test('parseMonth accepts YYYY-MM and rejects out-of-range or junk', () => {
  const today = '2026-11-30';
  assert.deepEqual(cal.parseMonth(undefined, today), { year: 2026, month: 11, key: '2026-11', fromQuery: false });
  assert.deepEqual(cal.parseMonth('', today), { year: 2026, month: 11, key: '2026-11', fromQuery: false });
  assert.deepEqual(cal.parseMonth('2027-01', today), { year: 2027, month: 1, key: '2027-01', fromQuery: true });
  assert.equal(cal.parseMonth('2027-13', today).fromQuery, false);
  assert.equal(cal.parseMonth('2027-00', today).fromQuery, false);
  assert.equal(cal.parseMonth('2027-1', today).fromQuery, false);
  assert.equal(cal.parseMonth('foo', today).fromQuery, false);
  assert.equal(cal.parseMonth('2027-01-15', today).fromQuery, false);
  assert.deepEqual(cal.parseMonth('2027-13', today).key, '2026-11');
});

test('shiftMonth and monthRange wrap years and honour month bounds', () => {
  assert.deepEqual(cal.shiftMonth(2027, 1, -1), { year: 2026, month: 12, key: '2026-12' });
  assert.deepEqual(cal.shiftMonth(2026, 12, 1), { year: 2027, month: 1, key: '2027-01' });
  assert.deepEqual(cal.monthRange(2027, 1), { start: '2027-01-01', end: '2027-01-31' });
  assert.deepEqual(cal.monthRange(2028, 2), { start: '2028-02-01', end: '2028-02-29' });
  assert.equal(cal.daysInMonth(2027, 2), 28);
  assert.equal(cal.monthLabel('2027-01'), 'January 2027');
});

test('buildMonth: January 2027 starts Friday, pads from December, 31 in-month days', () => {
  const m = cal.buildMonth(2027, 1, [], '2026-11-30');
  assert.equal(m.key, '2027-01');
  assert.equal(m.label, 'January 2027');
  assert.equal(m.prev.key, '2026-12');
  assert.equal(m.next.key, '2027-02');
  assert.equal(m.weeks[0][0].iso, '2026-12-28');
  assert.equal(m.weeks[0][0].inMonth, false);
  assert.equal(m.weeks[0][4].iso, '2027-01-01'); // Friday
  assert.equal(m.weeks[0][4].inMonth, true);
  const inMonth = m.weeks.flat().filter((d) => d.inMonth);
  assert.equal(inMonth.length, 31);
  assert.equal(inMonth[0].iso, '2027-01-01');
  assert.equal(inMonth[30].iso, '2027-01-31');
  assert.equal(m.weeks[m.weeks.length - 1][6].iso, '2027-01-31');
  assert.equal(m.eventCount, 0);
});

test('buildMonth expands a multi-day event across each day, including a month boundary', () => {
  const ev = { id: 7, title: 'Ryder Cup', event_date: '2027-06-12', end_date: '2027-06-13', tee_time: '08:00', course_name: 'Test Links', status: 'scheduled' };
  const jun = cal.buildMonth(2027, 6, [ev], '2026-11-30');
  const d12 = jun.weeks.flat().find((d) => d.iso === '2027-06-12');
  const d13 = jun.weeks.flat().find((d) => d.iso === '2027-06-13');
  const d14 = jun.weeks.flat().find((d) => d.iso === '2027-06-14');
  assert.equal(d12.events.length, 1);
  assert.equal(d13.events.length, 1);
  assert.equal(d14.events.length, 0);
  assert.equal(d12.events[0].id, 7);
  const span = { id: 8, title: 'New Year', event_date: '2026-12-31', end_date: '2027-01-01', tee_time: '10:00', status: 'scheduled' };
  const dec = cal.buildMonth(2026, 12, [span], '2026-11-30');
  const jan = cal.buildMonth(2027, 1, [span], '2026-11-30');
  assert.equal(dec.weeks.flat().find((d) => d.iso === '2026-12-31').events.length, 1);
  assert.equal(jan.weeks.flat().find((d) => d.iso === '2027-01-01').events.length, 1);
  assert.equal(jan.weeks.flat().find((d) => d.iso === '2026-12-31').events.length, 1); // visible in the leading pad
});

test('buildMonth keeps cancelled events and adjacentMonthsWithEvents skips empty months', () => {
  const cancelled = { id: 1, title: 'Washed out', event_date: '2027-03-15', tee_time: '09:30', status: 'cancelled' };
  const mar = cal.buildMonth(2027, 3, [cancelled], '2026-11-30');
  assert.equal(mar.eventCount, 1);
  assert.equal(mar.agenda[0].events[0].status, 'cancelled');
  const spans = [
    { event_date: '2027-01-30', end_date: null },
    { event_date: '2027-06-12', end_date: '2027-06-13' },
  ];
  assert.deepEqual(cal.adjacentMonthsWithEvents(spans, '2027-03'), { prev: '2027-01', next: '2027-06' });
  assert.deepEqual(cal.adjacentMonthsWithEvents(spans, '2027-01'), { prev: null, next: '2027-06' });
  assert.deepEqual(cal.adjacentMonthsWithEvents(spans, '2027-06'), { prev: '2027-01', next: null });
});

function addCalEvent(db, { season, course, title, date, end = null, tee = '10:00', status = 'scheduled' }) {
  return db.prepare(`INSERT INTO events(season_id,title,course_id,event_date,end_date,tee_time,format,scoring_basis,status)
    VALUES (?,?,?,?,?,?, 'stableford','stableford',?)`).run(season, title, course, date, end, tee, status).lastInsertRowid;
}

async function setupCal() {
  const m = miniSociety([10, 14]);
  const jan = addCalEvent(m.db, { season: m.season, course: m.course, title: 'Opening Day', date: '2027-01-30', tee: '10:16' });
  const cup = addCalEvent(m.db, { season: m.season, course: m.course, title: 'Ryder Cup', date: '2027-06-12', end: '2027-06-13', tee: '08:00' });
  const washed = addCalEvent(m.db, { season: m.season, course: m.course, title: 'Washed out', date: '2027-03-15', tee: '09:30', status: 'cancelled' });
  const srv = await startApp(m.db);
  return { ...m, ...srv, jan, cup, washed, client: new Client(srv.base) };
}

test('GET /calendar defaults to the current UK month and navigates by query string', async (t) => {
  const s = await setupCal(); t.after(s.close);
  const today = cal.londonToday();
  const cur = (await s.client.get('/calendar'));
  assert.equal(cur.status, 200);
  assert.match(cur.text_, new RegExp(cal.monthLabel(today.slice(0, 7)).replace(' ', ' [\\\\s\\\\S]*')));
  assert.match(cur.text_, /href="\/calendar\?month=\d{4}-\d{2}" rel="prev"/);
  assert.match(cur.text_, /href="\/calendar\?month=\d{4}-\d{2}" rel="next"/);
  assert.match(cur.text_, /href="\/calendar"/);
  assert.match(cur.text_, /href="\/calendar"[^>]*>Today/);
  const jan = await s.client.get('/calendar?month=2027-01');
  assert.equal(jan.status, 200);
  assert.match(jan.text_, /January/);
  assert.match(jan.text_, /2027/);
  assert.match(jan.text_, /href="\/calendar\?month=2026-12"/);
  assert.match(jan.text_, /href="\/calendar\?month=2027-02"/);
  assert.match(jan.text_, new RegExp(`href="/events/${s.jan}"`));
  assert.match(jan.text_, /Opening Day/);
  assert.match(jan.text_, /Test Links · 10:16/);
  const bad = await s.client.get('/calendar?month=2027-13');
  assert.equal(bad.status, 302);
  assert.equal(bad.headers.get('location'), '/calendar');
  assert.equal((await s.client.get('/calendar?month=foo')).status, 302);
  assert.equal((await s.client.get('/calendar?month=2027-00')).status, 302);
});

test('calendar shows cancelled events struck through and multi-day events on each day', async (t) => {
  const s = await setupCal(); t.after(s.close);
  const mar = await s.client.get('/calendar?month=2027-03');
  assert.equal(mar.status, 200);
  assert.match(mar.text_, new RegExp(`<a class="cal-ev cancelled" href="/events/${s.washed}"`));
  assert.match(mar.text_, /Washed out/);
  assert.match(mar.text_, /Test Links · 09:30/);
  assert.match(mar.text_, /<span class="sr">Cancelled<\/span>/);
  const jun = await s.client.get('/calendar?month=2027-06');
  assert.equal(jun.status, 200);
  const href = new RegExp(`href="/events/${s.cup}"`, 'g');
  assert.equal((jun.text_.match(href) || []).length >= 4, true, 'event link on both days in grid and agenda');
  assert.match(jun.text_, /datetime="2027-06-12"/);
  assert.match(jun.text_, /datetime="2027-06-13"/);
  assert.doesNotMatch(jun.text_, /datetime="2027-06-14"/);
});

test('empty months say so and offer a jump to the next month with events', async (t) => {
  const s = await setupCal(); t.after(s.close);
  const r = await s.client.get('/calendar?month=2027-04');
  assert.equal(r.status, 200);
  assert.match(r.text_, /No events in April 2027/);
  assert.match(r.text_, /href="\/calendar\?month=2027-03"/);
  assert.match(r.text_, /href="\/calendar\?month=2027-06"/);
  assert.match(r.text_, /Next event: June 2027/);
});

test('calendar is public with the Events pages, and 404s when Events are switched off', async (t) => {
  const s = await setupCal(); t.after(s.close);
  assert.equal((await s.client.get('/calendar')).status, 200);
  assert.match((await s.client.get('/')).text_, /href="\/calendar"/);
  assert.match((await s.client.get('/events')).text_, /href="\/calendar"/);
  setSetting(s.db, 'feature_events', '0');
  assert.equal((await s.client.get('/calendar')).status, 404);
  assert.equal((await s.client.get('/events')).status, 404);
  assert.doesNotMatch((await s.client.get('/')).text_, /href="\/calendar"/);
});
