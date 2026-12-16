// Shared date helpers. ES2015 CommonJS, runs in goja (PocketBase) and in the web app.
// Dates are 'YYYY-MM-DD' strings. Never reads the clock; callers pass "now" in.
var DAY_MS = 86400000;
var IST_OFFSET_MS = 19800000; // UTC+5:30, no DST
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n, w) {
  var s = String(n);
  while (s.length < w) s = '0' + s;
  return s;
}

// 'YYYY-MM-DD' -> UTC-midnight ms; throws on malformed or impossible dates.
function parse(d) {
  var m = typeof d === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(d) : null;
  if (!m) throw new Error('Invalid date: ' + d);
  var y = Number(m[1]);
  var mo = Number(m[2]);
  var da = Number(m[3]);
  var ms = Date.UTC(y, mo - 1, da);
  var t = new Date(ms);
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== da) {
    throw new Error('Invalid date: ' + d);
  }
  return ms;
}

function toStr(ms) {
  var t = new Date(ms);
  return pad(t.getUTCFullYear(), 4) + '-' + pad(t.getUTCMonth() + 1, 2) + '-' + pad(t.getUTCDate(), 2);
}

function todayIST(nowMs) {
  if (typeof nowMs !== 'number' || !isFinite(nowMs)) throw new Error('Invalid nowMs: ' + nowMs);
  return toStr(nowMs + IST_OFFSET_MS);
}

function addDays(d, n) {
  if (typeof n !== 'number' || Math.floor(n) !== n) throw new Error('addDays: n must be an integer, got ' + n);
  return toStr(parse(d) + n * DAY_MS);
}

function diffDays(a, b) {
  return Math.round((parse(a) - parse(b)) / DAY_MS);
}

function maxDate(a, b) {
  return diffDays(a, b) >= 0 ? a : b;
}

function fmt(d) {
  parse(d);
  return fmtShort(d) + '-' + d.slice(0, 4);
}

function fmtShort(d) {
  parse(d);
  return d.slice(8, 10) + '-' + MONTHS[Number(d.slice(5, 7)) - 1];
}

function signedDays(n) {
  if (typeof n !== 'number' || Math.floor(n) !== n) throw new Error('signedDays: n must be an integer, got ' + n);
  if (n > 0) return '+' + n;
  if (n < 0) return '−' + (-n);
  return '0';
}

function isMonday(d) {
  return new Date(parse(d)).getUTCDay() === 1;
}

// Monday (YYYY-MM-DD) of the Mon-Sun week containing d.
function weekStart(d) {
  var dow = new Date(parse(d)).getUTCDay(); // 0 = Sunday
  return addDays(d, -((dow + 6) % 7));
}

// ISO 8601 week label 'YYYY-Www' (week 1 holds the year's first Thursday).
function isoWeek(d) {
  var thursday = addDays(weekStart(d), 3);
  var year = Number(thursday.slice(0, 4));
  var week = Math.floor(diffDays(thursday, year + '-01-01') / 7) + 1;
  return year + '-W' + pad(week, 2);
}

module.exports = {
  weekStart: weekStart,
  isoWeek: isoWeek,
  todayIST: todayIST,
  addDays: addDays,
  diffDays: diffDays,
  maxDate: maxDate,
  fmt: fmt,
  fmtShort: fmtShort,
  signedDays: signedDays,
  isMonday: isMonday
};
