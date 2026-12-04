'use strict';

process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setSetting } = require('../src/db');
const splash = require('../src/lib/splash');
const { miniSociety, startApp, Client } = require('./helpers');

function londonToday() { return splash.londonDate(); }

function setSplash(db, over = {}) {
  const today = londonToday();
  const vals = {
    splash_on: '1',
    splash_start: today,
    splash_end: today,
    splash_title: 'Happy Holidays from the society',
    splash_subtitle: 'See you on the first tee',
    ...over,
  };
  for (const [k, v] of Object.entries(vals)) setSetting(db, k, v);
  return vals;
}

async function setup(over = {}) {
  const m = miniSociety([10, 14]);
  m.db.prepare("UPDATE users SET role='admin' WHERE id=?").run(m.ids[0]);
  setSplash(m.db, over.splash);
  const srv = await startApp(m.db, over.app || {});
  return { ...m, ...srv };
}

test('splash window: on between start and end inclusive (Europe/London), off otherwise', () => {
  const S = { splash_on: '1', splash_start: '2026-12-04', splash_end: '2026-12-05', splash_title: 'Hi' };
  assert.equal(splash.isActive(S, new Date('2026-12-03T23:59:00Z')), false);
  assert.equal(splash.isActive(S, new Date('2026-12-04T00:00:00Z')), true);
  assert.equal(splash.isActive(S, new Date('2026-12-05T23:59:00Z')), true);
  assert.equal(splash.isActive(S, new Date('2026-12-06T00:00:00Z')), false);
  assert.equal(splash.isActive({ ...S, splash_on: '0' }, new Date('2026-12-04T12:00:00Z')), false);
  assert.equal(splash.isActive({ ...S, splash_start: '', splash_end: '' }, new Date('2026-12-04T12:00:00Z')), false);
  assert.equal(splash.config(S, new Date('2026-12-04T12:00:00Z')).title, 'Hi');
  assert.equal(splash.config(S, new Date('2026-12-06T00:00:00Z')), null);
});

test('after a successful login inside the window, the splash renders once and not on the next page', async (t) => {
  const s = await setup(); t.after(s.close);
  const c = new Client(s.base);
  const login = await c.login('p1@t.example');
  assert.equal(login.status, 302);
  const first = await c.get('/');
  assert.equal(first.status, 200);
  assert.match(first.text_, /id="festive-splash"/);
  assert.match(first.text_, /Happy Holidays from the society/);
  assert.match(first.text_, /See you on the first tee/);
  assert.match(first.text_, /id="splash-cfg"/);
  assert.match(first.text_, /Welcome back/);
  const second = await c.get('/');
  assert.equal(second.status, 200);
  assert.doesNotMatch(second.text_, /id="festive-splash"/);
  assert.match(second.text_, /id="splash-cfg"/, 'config stays so a first visit in a new browser tab can still show it');
});

test('member username login also gets the splash once', async (t) => {
  const s = await setup({ app: { adminLoginOnly: true } }); t.after(s.close);
  const users = require('../src/lib/users');
  s.db.prepare('UPDATE users SET username=?, password_hash=? WHERE id=?').run('bob.member', users.hashPassword('passw0rd'), s.ids[1]);
  const c = new Client(s.base);
  const tokenPage = await c.get('/login');
  const m = tokenPage.text_.match(/name="_csrf" value="([^"]+)"/);
  const r = await c.req('POST', '/login', { form: { _csrf: m[1], email: 'bob.member', password: 'passw0rd' } });
  assert.equal(r.status, 302);
  c.loggedIn = true;
  const first = await c.get('/');
  assert.match(first.text_, /id="festive-splash"/);
  assert.match(first.text_, /Happy Holidays from the society/);
  assert.doesNotMatch((await c.get('/')).text_, /id="festive-splash"/);
});

test('the splash does not render outside the window, even after login', async (t) => {
  const s = await setup({ splash: { splash_start: '2020-01-01', splash_end: '2020-01-02' } }); t.after(s.close);
  const c = new Client(s.base);
  assert.equal((await c.login('p1@t.example')).status, 302);
  const page = await c.get('/');
  assert.doesNotMatch(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /id="splash-cfg"/);
  assert.doesNotMatch(page.text_, /Happy Holidays from the society/);
});

test('the splash stays off when switched off, even with dates covering today', async (t) => {
  const s = await setup({ splash: { splash_on: '0' } }); t.after(s.close);
  const c = new Client(s.base);
  assert.equal((await c.login('p1@t.example')).status, 302);
  const page = await c.get('/');
  assert.doesNotMatch(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /id="splash-cfg"/);
});

test('visitors who are not logged in never see the splash, even inside the window', async (t) => {
  const s = await setup(); t.after(s.close);
  const page = await new Client(s.base).get('/');
  assert.doesNotMatch(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /id="splash-cfg"/);
  const denied = await new Client(s.base).login('p1@t.example', 'wrong-password-1');
  assert.equal(denied.status, 401);
  assert.doesNotMatch(denied.text_, /id="festive-splash"/);
});

test('a fresh site leaves the splash switched off until an admin turns it on', async (t) => {
  const m = miniSociety([10]);
  m.db.prepare("UPDATE users SET role='admin' WHERE id=?").run(m.ids[0]);
  const srv = await startApp(m.db, {});
  t.after(srv.close);
  const a = new Client(srv.base);
  assert.equal((await a.login('p1@t.example')).status, 302);
  const first = await a.get('/');
  assert.doesNotMatch(first.text_, /id="festive-splash"/);
  const form = await a.get('/admin/settings');
  assert.match(form.text_, /Festive splash/);
  assert.match(form.text_, /name="splash_title"/);
  const r = await a.post('/admin/settings', {
    society_name: 'The Test Golf Society', short_name: 'Test GS', hero_title: 'Test', currency: '£',
    default_allowance: '95', max_index: '54', default_start_index: '28',
    positions: '30, 24', participation: '5',
    splash_on: '1', splash_start: londonToday(), splash_end: londonToday(),
    splash_title: 'Happy Holidays from the society', splash_subtitle: 'See you on the first tee',
  });
  assert.equal(r.status, 302);
  const saved = require('../src/db').getSettings(m.db);
  assert.equal(saved.splash_on, '1');
  assert.equal(saved.splash_title, 'Happy Holidays from the society');
});
