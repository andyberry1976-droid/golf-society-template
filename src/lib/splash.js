'use strict';
// Festive home-page splash: a one-off overlay between splash_start and splash_end (inclusive, Europe/London).
// Settings: splash_on ('1'|'0'), splash_start, splash_end (YYYY-MM-DD), splash_title, splash_subtitle.

function londonDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function isDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(String(s) + 'T12:00:00Z'));
}

function isActive(S, now = new Date()) {
  if (!S || S.splash_on !== '1') return false;
  const start = String(S.splash_start || '').trim();
  const end = String(S.splash_end || '').trim();
  if (!isDate(start) || !isDate(end) || end < start) return false;
  const today = londonDate(now);
  return today >= start && today <= end;
}

function config(S, now = new Date()) {
  if (!isActive(S, now)) return null;
  const title = String(S.splash_title || '').trim() || 'Happy Holidays from the society';
  const subtitle = String(S.splash_subtitle || '').trim();
  return {
    title,
    subtitle,
    start: String(S.splash_start).trim(),
    end: String(S.splash_end).trim(),
  };
}

module.exports = { londonDate, isDate, isActive, config };
