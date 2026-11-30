'use strict';

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function pad2(n) { return String(n).padStart(2, '0'); }

function isoDate(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }

/** Today's date in Europe/London as YYYY-MM-DD. */
function londonToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Monday = 0 … Sunday = 6, from a YYYY-MM-DD date. */
function weekdayMon0(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/**
 * Parse ?month=YYYY-MM. Invalid or missing values fall back to the current UK month.
 * Returns { year, month, key, fromQuery }.
 */
function parseMonth(query, todayIso) {
  const today = todayIso || londonToday();
  const cur = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)), key: today.slice(0, 7), fromQuery: false };
  const m = String(query || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return cur;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return cur;
  return { year, month, key: `${m[1]}-${m[2]}`, fromQuery: true };
}

function shiftMonth(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  return { year: y, month: mo, key: `${y}-${pad2(mo)}` };
}

function monthRange(year, month) {
  return { start: isoDate(year, month, 1), end: isoDate(year, month, daysInMonth(year, month)) };
}

function monthLabel(key) {
  const [y, m] = String(key).split('-').map(Number);
  return `${FULL_MONTHS[m - 1]} ${y}`;
}

function eventEnd(event) {
  return event.end_date && event.end_date > event.event_date ? event.end_date : event.event_date;
}

function eventDays(event) {
  const days = [];
  for (let d = event.event_date; d <= eventEnd(event); d = addDays(d, 1)) days.push(d);
  return days;
}

function monthsSpannedByEvent(event) {
  const start = event.event_date.slice(0, 7);
  const end = eventEnd(event).slice(0, 7);
  const months = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const ey = Number(end.slice(0, 4));
  const em = Number(end.slice(5, 7));
  while (y < ey || (y === ey && m <= em)) {
    months.push(`${y}-${pad2(m)}`);
    const n = shiftMonth(y, m, 1);
    y = n.year; m = n.month;
  }
  return months;
}

/** Nearest months (YYYY-MM) that contain an event, relative to `key`. */
function adjacentMonthsWithEvents(events, key) {
  const set = new Set();
  for (const e of events) for (const m of monthsSpannedByEvent(e)) set.add(m);
  const all = [...set].sort();
  return {
    prev: [...all].reverse().find((m) => m < key) || null,
    next: all.find((m) => m > key) || null,
  };
}

function buildMonth(year, month, events, todayIso) {
  const today = todayIso || londonToday();
  const { start, end } = monthRange(year, month);
  const gridStart = addDays(start, -weekdayMon0(start));
  const gridEnd = addDays(end, 6 - weekdayMon0(end));

  const byDay = new Map();
  for (const e of events) {
    for (const d of eventDays(e)) {
      if (d < gridStart || d > gridEnd) continue;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(e);
    }
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => String(a.tee_time || '').localeCompare(String(b.tee_time || '')) || String(a.title || '').localeCompare(String(b.title || '')) || (a.id || 0) - (b.id || 0));
  }

  const weeks = [];
  let day = gridStart;
  while (day <= gridEnd) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      const inMonth = day >= start && day <= end;
      week.push({
        iso: day,
        date: Number(day.slice(8, 10)),
        inMonth,
        isToday: day === today,
        events: byDay.get(day) || [],
      });
      day = addDays(day, 1);
    }
    weeks.push(week);
  }

  const agenda = [];
  for (const week of weeks) for (const d of week) if (d.inMonth && d.events.length) agenda.push(d);
  const eventCount = agenda.reduce((n, d) => n + d.events.length, 0);
  const key = `${year}-${pad2(month)}`;

  return {
    year, month, key, label: `${FULL_MONTHS[month - 1]} ${year}`,
    start, end, today,
    isCurrent: key === today.slice(0, 7),
    prev: shiftMonth(year, month, -1),
    next: shiftMonth(year, month, 1),
    weeks, agenda, eventCount,
  };
}

module.exports = {
  FULL_MONTHS, DOW, pad2, isoDate, londonToday, daysInMonth, addDays, weekdayMon0,
  parseMonth, shiftMonth, monthRange, monthLabel, eventEnd, eventDays,
  monthsSpannedByEvent, adjacentMonthsWithEvents, buildMonth,
};
