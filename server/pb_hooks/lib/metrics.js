// Overdue and update-status metrics. ES2015 CommonJS (goja-safe); dates are 'YYYY-MM-DD'.
var dates = require('./dates.js');

var OPEN = { open: true, in_progress: true, waiting: true };

function daysOverdue(task, today) {
  if (!OPEN[task.status]) return 0;
  var d = dates.diffDays(today, task.original_target);
  return d > 0 ? d : 0;
}

function overdueBucket(days) {
  if (days <= 0) return 'on_time';
  if (days <= 7) return '1-7';
  if (days <= 15) return '8-15';
  if (days <= 30) return '16-30';
  return '>30';
}

function updateStatus(task, today, settings) {
  if (!OPEN[task.status]) return 'on_time';
  var window = settings.windows[task.priority];
  var since = dates.diffDays(today, task.last_updated || task.created);
  var nad = task.next_action_date;
  if ((nad && today > nad) || since > window) return 'late';
  if (today === nad || since === window) return 'due';
  return 'on_time';
}

function commitmentKept(nextActions, fromDate, toDate) {
  var due = 0;
  var kept = 0;
  for (var i = 0; i < nextActions.length; i++) {
    var na = nextActions[i];
    if (na.outcome === 'replaced') continue;
    if (na.due < fromDate || na.due > toDate) continue;
    due++;
    if (na.outcome === 'kept') kept++;
  }
  return { due: due, kept: kept, pct: due === 0 ? null : Math.floor(kept * 100 / due) };
}

var BUCKETS = ['on_time', '1-7', '8-15', '16-30', '>30'];
var OTHER = 'Vendor / other';
var ZERO = { open: 0, overdue: 0, opened: 0, closed: 0, due: 0, kept: 0 };

function pct(num, den) { return den === 0 ? null : Math.round(num * 100 / den); }
// Commitment kept % everywhere rounds down (as commitmentKept): 2 of 3 is 66%, never shown above the truth.
function keptPct(kept, due) { return due === 0 ? null : Math.floor(kept * 100 / due); }
function inRange(d, from, to) { return !!d && d >= from && d <= to; }
function isClosedIn(t, from, to) { return t.status === 'closed' && inRange(t.closed_at, from, to); }

// Opened / closed task counts and commitments due / kept in [from, to] (kept uses commitmentKept).
function weekCounts(tasks, nextActions, from, to) {
  var c = { opened: 0, closed: 0 };
  for (var i = 0; i < tasks.length; i++) {
    if (inRange(tasks[i].created, from, to)) c.opened++;
    if (isClosedIn(tasks[i], from, to)) c.closed++;
  }
  var k = commitmentKept(nextActions, from, to);
  c.due = k.due;
  c.kept = k.kept;
  return c;
}

// Weekly snapshot (stored every Monday) for the week that ended before `today`:
// per department totals, normal ('n') and restricted / Manpower ('r') apart so the endpoint can
// leave out the restricted part for callers who may not see it. Tasks carry department and
// restricted; nextActions carry department and restricted of their task.
function buildSnapshot(tasks, nextActions, today) {
  var from = dates.addDays(dates.weekStart(today), -7);
  var to = dates.addDays(from, 6);
  var deps = {};
  function slot(dep, restricted) {
    if (!deps[dep]) deps[dep] = { n: Object.assign({}, ZERO), r: Object.assign({}, ZERO) };
    return deps[dep][restricted ? 'r' : 'n'];
  }
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t.department) continue;
    var s = slot(t.department, t.restricted);
    if (OPEN[t.status]) {
      s.open++;
      if (daysOverdue(t, today) > 0) s.overdue++;
    }
    if (inRange(t.created, from, to)) s.opened++;
    if (isClosedIn(t, from, to)) s.closed++;
  }
  for (var j = 0; j < nextActions.length; j++) {
    var n = nextActions[j];
    if (!n.department) continue;
    var k = commitmentKept([n], from, to);
    var ns = slot(n.department, n.restricted);
    ns.due += k.due;
    ns.kept += k.kept;
  }
  return { week: dates.isoWeek(from), data: { weekStart: from, asOf: today, departments: deps } };
}

// Snapshot totals for the selected departments (all when depts is empty).
function snapshotTotals(snap, depts) {
  var tot = Object.assign({}, ZERO);
  var all = (snap && snap.data && snap.data.departments) || {};
  for (var id in all) {
    if (depts.length && depts.indexOf(id) < 0) continue;
    var parts = [all[id].n, all[id].r];
    for (var p = 0; p < parts.length; p++) {
      if (!parts[p]) continue;
      for (var f in tot) tot[f] += parts[p][f] || 0;
    }
  }
  return tot;
}

// Team dashboard (Spec Rev 1 §11). tasks: {id, code, title, status, owner, ownerName, department,
// category (name), priority, waiting_on, original_target, created, closed_at}; nextActions:
// {owner, due, outcome}; snapshots: [{week, data}]; departmentIds: [] = every department;
// allDepartments (optional): [{id, name}] to match waiting_on against department names.
// "This week" is the Mon-Sun week containing today; overdue counts from the original target.
function buildDashboard(tasks, nextActions, snapshots, today, settings, departmentIds, allDepartments) {
  var depts = departmentIds || [];
  tasks = tasks.filter(function (t) { return !depts.length || depts.indexOf(t.department) >= 0; });
  var ws = dates.weekStart(today);
  var lastWs = dates.addDays(ws, -7);
  var lastWe = dates.addDays(ws, -1);
  var snapByWeek = {};
  (snapshots || []).forEach(function (s) { snapByWeek[s.week] = s; });

  var open = tasks.filter(function (t) { return OPEN[t.status]; });
  var overdue = open.filter(function (t) { return daysOverdue(t, today) > 0; });
  var thisWeek = weekCounts(tasks, [], ws, today);
  var prevSnap = snapByWeek[dates.isoWeek(lastWs)];
  var prevTot = prevSnap ? snapshotTotals(prevSnap, depts) : null;
  var prevWeek = prevTot || weekCounts(tasks, [], lastWs, lastWe);

  var fourFrom = dates.addDays(today, -27);
  var kept4 = commitmentKept(nextActions, fourFrom, today);
  var prevDue = 0;
  var prevKept = 0;
  var prevFound = false;
  for (var w = 4; w >= 1; w--) {
    var sn = snapByWeek[dates.isoWeek(dates.addDays(ws, -7 * w))];
    if (!sn) continue;
    var tt = snapshotTotals(sn, depts);
    prevFound = true;
    prevDue += tt.due;
    prevKept += tt.kept;
  }
  if (!prevFound) {
    var pk = commitmentKept(nextActions, dates.addDays(ws, -28), lastWe);
    prevDue = pk.due;
    prevKept = pk.kept;
  }

  var headline = {
    open: { value: open.length, prev: prevTot ? prevTot.open : null },
    overdue: {
      count: overdue.length,
      pct: pct(overdue.length, open.length),
      prevCount: prevTot ? prevTot.overdue : null,
      prevPct: prevTot ? pct(prevTot.overdue, prevTot.open) : null
    },
    kept: { due: kept4.due, kept: kept4.kept, pct: keptPct(kept4.kept, kept4.due), prevPct: keptPct(prevKept, prevDue) },
    opened: { value: thisWeek.opened, prev: prevWeek.opened },
    closed: { value: thisWeek.closed, prev: prevWeek.closed }
  };

  var people = {};
  var order = [];
  function person(id, name) {
    if (!people[id]) { people[id] = { owner: id, name: name || '', buckets: { on_time: 0, '1-7': 0, '8-15': 0, '16-30': 0, '>30': 0 }, total: 0 }; order.push(id); }
    return people[id];
  }
  tasks.forEach(function (t) { if (t.owner) person(t.owner, t.ownerName); });
  open.forEach(function (t) {
    if (!t.owner) return;
    var p = person(t.owner, t.ownerName);
    p.buckets[overdueBucket(daysOverdue(t, today))]++;
    p.total++;
  });
  var byName = function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); };
  var loadByPerson = order.map(function (id) { return people[id]; }).filter(function (p) { return p.total > 0; })
    .sort(function (a, b) { return b.total - a.total || byName(a, b); });
  var keptByPerson = order.map(function (id) {
    var mine = nextActions.filter(function (n) { return n.owner === id; });
    return { owner: id, name: people[id].name, week: commitmentKept(mine, ws, today), fourWeek: commitmentKept(mine, fourFrom, today) };
  }).filter(function (p) { return p.fourWeek.due > 0 || p.week.due > 0; }).sort(byName);

  var openedClosed12w = [];
  var overduePct12w = [];
  for (var i = 11; i >= 0; i--) {
    var start = dates.addDays(ws, -7 * i);
    var label = dates.isoWeek(start);
    var row;
    var op;
    if (i === 0) {
      row = thisWeek;
      op = pct(overdue.length, open.length);
    } else {
      var sw = snapByWeek[label];
      var st = sw ? snapshotTotals(sw, depts) : null;
      row = st || { opened: 0, closed: 0 };
      op = st ? pct(st.overdue, st.open) : null;
    }
    openedClosed12w.push({ week: label, start: start, opened: row.opened, closed: row.closed });
    overduePct12w.push({ week: label, start: start, pct: op });
  }

  var cats = {};
  open.forEach(function (t) {
    var c = cats[t.category] || (cats[t.category] = { category: t.category, open: 0, overdue: 0 });
    c.open++;
    if (daysOverdue(t, today) > 0) c.overdue++;
  });
  var byCategory = Object.keys(cats).map(function (k) { return cats[k]; })
    .sort(function (a, b) { return b.open - a.open || (a.category < b.category ? -1 : 1); });

  var deptByName = {};
  (allDepartments || []).forEach(function (d) { deptByName[d.name.trim().toLowerCase()] = d.name; });
  var waiting = {};
  open.forEach(function (t) {
    if (t.status !== 'waiting') return;
    var label = deptByName[String(t.waiting_on || '').trim().toLowerCase()] || OTHER;
    waiting[label] = (waiting[label] || 0) + 1;
  });
  var waitingOn = Object.keys(waiting).map(function (k) { return { label: k, count: waiting[k] }; })
    .sort(function (a, b) { return b.count - a.count || (a.label < b.label ? -1 : 1); });

  var oldestOverdue = overdue.map(function (t) {
    return { id: t.id, code: t.code, title: t.title, owner: t.owner, ownerName: t.ownerName, priority: t.priority, days: daysOverdue(t, today) };
  }).sort(function (a, b) { return b.days - a.days || (a.id < b.id ? -1 : 1); }).slice(0, 10);

  return {
    headline: headline, loadByPerson: loadByPerson, keptByPerson: keptByPerson, openedClosed12w: openedClosed12w,
    overduePct12w: overduePct12w, byCategory: byCategory, waitingOn: waitingOn, oldestOverdue: oldestOverdue,
    target: settings.commitment_target, buckets: BUCKETS
  };
}

module.exports = {
  buildDashboard: buildDashboard,
  buildSnapshot: buildSnapshot,
  daysOverdue: daysOverdue,
  overdueBucket: overdueBucket,
  updateStatus: updateStatus,
  commitmentKept: commitmentKept
};
