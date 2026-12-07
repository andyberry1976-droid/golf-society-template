'use strict';
/**
 * Site config: everything that makes one society's build bespoke lives in sites/<slug>/:
 *   site.config.json  name, branding (text, colours, logo), default settings, feature-flag defaults,
 *                     rule modules (handicap + scoring) and how to seed;
 *   seed/             that society's seed data (and, optionally, a bespoke seed script);
 *   logo.svg etc.     static assets, served at /site/<file>.
 * Pick the site with SITE=<slug> (default: demo) or SITE_DIR=/abs/path.
 */
const fs = require('fs');
const path = require('path');

const SITES_DIR = path.join(__dirname, '..', 'sites');
const FEATURE_NAMES = ['rsvp', 'birdie_league', 'fedex_cup', 'matchplay', 'majors', 'hall_of_fame', 'awards'];
const COLOR_VARS = {
  primary: '--em', primary_dark: '--em-d', accent: '--pk', highlight: '--yl', ink: '--ink', background: '--cream',
  // optional finer colour controls (defaults in app.css match the original look)
  primary_deep: '--em-dd', accent_dark: '--pk-d', accent_light: '--pk-l', accent_text: '--pk-t', on_accent: '--on-pk', accent_bright: '--pk-x',
  muted: '--mute', line: '--line', zebra: '--zebra', header: '--hd-bg', hero_from: '--hero-a', hero_to: '--hero-b',
  faint: '--faint', hero_glow: '--glow-pk', hero_glow_2: '--glow-pk2', hero_glow_highlight: '--glow-yl', soft_text: '--soft', focus: '--vi',
};
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

class ConfigError extends Error {}

function validate(c, where = 'site config') {
  const err = (m) => { throw new ConfigError(`${where}: ${m}`); };
  if (!c || typeof c !== 'object') err('not an object');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(c.slug || '')) err('slug must be lowercase letters, digits or dashes');
  if (!c.name || typeof c.name !== 'string') err('name is required');
  const b = c.branding || {};
  for (const [k, v] of Object.entries(b.colors || {})) {
    if (!COLOR_VARS[k]) err(`unknown colour "${k}" (use ${Object.keys(COLOR_VARS).join(', ')})`);
    if (!HEX.test(v)) err(`colour ${k} must be a hex colour like #0a7a55`);
  }
  for (const [k, v] of Object.entries(c.features || {})) {
    if (!FEATURE_NAMES.includes(k) && !require('./lib/features').KEYS.includes(k)) err(`unknown feature "${k}"`);
    if (typeof v !== 'boolean') err(`feature ${k} must be true or false`);
  }
  const rules = require('./rules');
  const hm = (c.rules && c.rules.handicap && c.rules.handicap.module) || 'society';
  if (!rules.HANDICAP[hm]) err(`unknown handicap module "${hm}" (have: ${Object.keys(rules.HANDICAP).join(', ')})`);
  const sm = (c.rules && c.rules.scoring && c.rules.scoring.module) || 'stableford-best-n';
  if (!rules.SCORING[sm]) err(`unknown scoring module "${sm}" (have: ${Object.keys(rules.SCORING).join(', ')})`);
  const seed = c.seed || { type: 'none' };
  if (!['none', 'custom', 'import'].includes(seed.type)) err('seed.type must be none, custom or import');
  return c;
}

function dirFor(slug) {
  if (process.env.SITE_DIR && !slug) return path.resolve(process.env.SITE_DIR);
  return path.join(SITES_DIR, slug || process.env.SITE || 'demo');
}

const cache = new Map();
function load(slug) {
  const dir = dirFor(slug);
  if (cache.has(dir)) return cache.get(dir);
  const file = path.join(dir, 'site.config.json');
  if (!fs.existsSync(file)) throw new ConfigError(`No site config at ${file}`);
  const c = validate(JSON.parse(fs.readFileSync(file, 'utf8')), file);
  c.dir = dir;
  cache.set(dir, c);
  return c;
}
load.clearCache = () => cache.clear();

const b01 = (v) => (v ? '1' : '0');

/** The settings rows a fresh database gets from this config (feature switches are separate, see features.defaults). */
function toSettings(c) {
  const b = c.branding || {}; const s = c.settings || {}; const h = (c.rules && c.rules.handicap) || {}; const sc = (c.rules && c.rules.scoring) || {};
  const rules = require('./rules');
  const out = {
    society_name: c.name,
    short_name: b.short_name || c.name,
    hero_title: b.hero_title || b.short_name || c.name,
    hero_ribbon: b.hero_ribbon || 'Golf Society',
    est_text: b.est_text || '',
    tagline: b.tagline || '',
    footer_blurb: b.footer_blurb || c.name,
    join_blurb: b.join_blurb || '',
    currency: s.currency || '£',
    prize_start_season: s.prize_start_season ? String(s.prize_start_season) : '', // first Prize Money season (blank = the current year)
    comp_prize_fund: s.comp_prize_fund ? (typeof s.comp_prize_fund === 'string' ? s.comp_prize_fund : JSON.stringify(s.comp_prize_fund)) : '', // season competition prize fund JSON
    contact_email: s.contact_email || '',
    invite_code: s.invite_code || '',
    invite_auto_approve: b01(s.invite_auto_approve),
    members_only: b01(s.members_only),
    default_allowance: String(h.default_allowance ?? 95),
    max_index: String(h.max_index ?? 54),
    soft_cap: b01(h.soft_cap ?? true),
    hard_cap: b01(h.hard_cap ?? true),
    default_start_index: String(h.default_start_index ?? 28),
    oom_default_scheme: JSON.stringify(rules.scoringScheme(sc.module || 'stableford-best-n', sc.options)),
    handicap_mode: h.module || 'society',
    society_hcp: JSON.stringify({ ...require('./lib/society').DEFAULT_SOCIETY_HCP, ...(h.options || {}) }),
    rules_text: ((c.rules && c.rules.text) || []).join('\n'),
    splash_on: b01(s.splash_on),
    splash_start: s.splash_start || '',
    splash_end: s.splash_end || '',
    splash_title: s.splash_title || 'Happy Holidays from the society',
    splash_subtitle: s.splash_subtitle || '',
  };
  return out;
}

/** CSS custom-property overrides for the theme colours (empty string when none). */
function themeCss(c) {
  const cols = (c && c.branding && c.branding.colors) || {};
  const decl = Object.entries(cols).filter(([k, v]) => COLOR_VARS[k] && HEX.test(v)).map(([k, v]) => `${COLOR_VARS[k]}:${v}`).join(';');
  let extra = '';
  try { if (c && c.dir) { const f = path.join(c.dir, 'theme.css'); if (fs.existsSync(f)) extra = fs.readFileSync(f, 'utf8').replace(/<\/style/gi, ''); } } catch (_) { /* optional per-site stylesheet */ }
  return (decl ? `:root{${decl}}` : '') + heroPatternCss(c) + extra;
}

/** branding.hero_pattern {colors:[squiggle1, squiggle2, dot]} recolours the hero squiggles (default yellow/pink/white). */
function heroPatternCss(c) {
  const hp = c && c.branding && c.branding.hero_pattern;
  if (!hp || !Array.isArray(hp.colors)) return '';
  const [a, b, d] = [0, 1, 2].map((i) => (HEX.test(hp.colors[i] || '') ? hp.colors[i] : ['#ffd23f', '#ff6fc1', '#ffffff'][i]).replace('#', '%23'));
  const svg = (star) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cg fill='none' stroke-width='5' stroke-linecap='round'%3E%3Cpath d='M20 30q8-10 16 0t16 0' stroke='${a}'/%3E%3Cpath d='M100 110q8-10 16 0t16 0' stroke='${b}'/%3E%3C/g%3E%3Ccircle cx='120' cy='30' r='5' fill='${d}'/%3E%3Ccircle cx='40' cy='120' r='5' fill='${a}'/%3E${star ? `%3Cpath d='M70 70l6 10 10 2-8 7 2 11-10-5-10 5 2-11-8-7 10-2z' fill='${b}' transform='scale(.6) translate(60 40)'/%3E` : ''}%3C/svg%3E")`;
  return `.hero:before{background:${svg(true)}}.page-hero:before{background:${svg(false)}}`;
}

/** Per-site wording: copy.pages.<key> {eyebrow, heading, lead} for page heroes, copy.text.<key> for other snippets. */
function copyFor(c) {
  const cp = (c && c.copy) || {};
  const pages = cp.pages || {}; const text = cp.text || {};
  return {
    page: (key) => pages[key] || {},
    text: (key, fallback) => (Object.prototype.hasOwnProperty.call(text, key) ? (Array.isArray(text[key]) ? text[key].join('\n') : text[key]) : fallback),
  };
}

/** The starter kit's old “Rebrand me…” footer text: a setup prompt, never shown to the public. */
const isPlaceholderBlurb = (t) => /Rebrand me in Admin/i.test(String(t || ''));

module.exports = { copyFor, heroPatternCss, isPlaceholderBlurb, load, validate, toSettings, themeCss, dirFor, SITES_DIR, FEATURE_NAMES, COLOR_VARS, ConfigError };
