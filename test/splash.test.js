'use strict';
process.env.BCRYPT_ROUNDS = '4';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setSetting } = require('../src/db');
const splash = require('../src/lib/splash');
const { miniSociety, startApp, Client } = require('./helpers');
const site = require('../src/site');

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

test('the home page shows the splash to visitors who are not logged in, inside the window', async (t) => {
  const s = await setup(); t.after(s.close);
  const page = await new Client(s.base).get('/');
  assert.equal(page.status, 200);
  assert.match(page.text_, /id="festive-splash"/);
  assert.match(page.text_, /id="splash-cfg"/);
  assert.match(page.text_, /Happy Holidays from the society/);
  assert.match(page.text_, /See you on the first tee/);
  assert.match(page.text_, /class="splash-logo"/);
  assert.match(page.text_, /\/site\/logo\.svg/);
});

test('the splash omits the logo when the society has not configured one', async (t) => {
  const base = site.load();
  const s = await setup({ app: { site: { ...base, branding: { ...base.branding, logo: null } } } }); t.after(s.close);
  const page = await new Client(s.base).get('/');
  assert.match(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /class="splash-logo"/);
});

test('other pages do not include the splash, even inside the window', async (t) => {
  const s = await setup(); t.after(s.close);
  const c = new Client(s.base);
  for (const path of ['/events', '/login', '/calendar']) {
    const page = await c.get(path);
    assert.doesNotMatch(page.text_, /id="festive-splash"/, path);
    assert.doesNotMatch(page.text_, /id="splash-cfg"/, path);
  }
});

test('the splash does not render on the home page outside the window', async (t) => {
  const s = await setup({ splash: { splash_start: '2020-01-01', splash_end: '2020-01-02' } }); t.after(s.close);
  const page = await new Client(s.base).get('/');
  assert.doesNotMatch(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /id="splash-cfg"/);
  assert.doesNotMatch(page.text_, /Happy Holidays from the society/);
});

test('the splash stays off when switched off, even with dates covering today', async (t) => {
  const s = await setup({ splash: { splash_on: '0' } }); t.after(s.close);
  const page = await new Client(s.base).get('/');
  assert.doesNotMatch(page.text_, /id="festive-splash"/);
  assert.doesNotMatch(page.text_, /id="splash-cfg"/);
});

test('a fresh site leaves the splash switched off until an admin turns it on', async (t) => {
  const m = miniSociety([10]);
  m.db.prepare("UPDATE users SET role='admin' WHERE id=?").run(m.ids[0]);
  const srv = await startApp(m.db, {});
  t.after(srv.close);
  const a = new Client(srv.base);
  const first = await a.get('/');
  assert.doesNotMatch(first.text_, /id="festive-splash"/);
  assert.equal((await a.login('p1@t.example')).status, 302);
  const form = await a.get('/admin/settings');
  assert.match(form.text_, /Festive splash/);
  assert.match(form.text_, /home page/);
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
  const home = await new Client(srv.base).get('/');
  assert.match(home.text_, /id="festive-splash"/);
});

test('the splash group is sized to the viewport so it fits a narrow phone', async (t) => {
  const s = await setup(); t.after(s.close);
  const css = await new Client(s.base).get('/css/app.css');
  assert.equal(css.status, 200);
  assert.match(css.text_, /min\(480px,calc\(100vw - 24px\)\)/);
  assert.match(css.text_, /safe-area-inset-left/);
  assert.match(css.text_, /\.festive-splash\{[^}]*z-index:400/);
  assert.match(css.text_, /flex:0 0 auto/);
  assert.doesNotMatch(css.text_, /splash-card\{[^}]*920px/);
});
