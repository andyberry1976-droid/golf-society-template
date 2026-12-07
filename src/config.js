'use strict';
const path = require('path');
const crypto = require('crypto');

const DEMO_PASSWORD = 'flamingo-demo-1';

/** EXTRA_ADMIN_EMAIL / EXTRA_ADMIN_PASSWORD / EXTRA_ADMIN_NAME, plus EXTRA_ADMIN_2_…, EXTRA_ADMIN_3_… up to 9. */
function extraAdmins(env) {
  const out = [];
  for (let i = 1; i <= 9; i++) {
    const p = i === 1 ? 'EXTRA_ADMIN' : `EXTRA_ADMIN_${i}`;
    const email = String(env[`${p}_EMAIL`] || '').trim(); const password = String(env[`${p}_PASSWORD`] || '');
    if (email) out.push({ email, password, name: String(env[`${p}_NAME`] || '').trim() || 'Test Admin', envName: p });
  }
  return out;
}

function load(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const cfg = {
    production,
    port: parseInt(env.PORT || '3000', 10),
    dbPath: env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'society.db'),
    sessionSecret: env.SESSION_SECRET || '',
    trustProxy: env.TRUST_PROXY ? (isNaN(+env.TRUST_PROXY) ? env.TRUST_PROXY : +env.TRUST_PROXY) : false,
    adminEmail: env.ADMIN_EMAIL || '',
    adminName: env.ADMIN_NAME || 'Society Admin',
    adminPassword: env.ADMIN_PASSWORD || '',
    // optional extra admin logins, recreated on start when missing (survive a restart on a host with no persistent disk)
    extraAdmins: extraAdmins(env),
    societyName: env.SOCIETY_NAME || 'Your Golf Society',
    secureCookies: production,
    loginLimit: { windowMs: 15 * 60 * 1000, limit: 10 },
    joinLimit: { windowMs: 60 * 60 * 1000, limit: 8 },
    demoPassword: DEMO_PASSWORD,
  };
  if (!cfg.sessionSecret) {
    if (production) throw new Error('SESSION_SECRET must be set in production (use e.g. `openssl rand -hex 32`).');
    cfg.sessionSecret = crypto.randomBytes(24).toString('hex'); // dev only: sessions reset on restart
  }
  return cfg;
}

module.exports = { load, DEMO_PASSWORD };
