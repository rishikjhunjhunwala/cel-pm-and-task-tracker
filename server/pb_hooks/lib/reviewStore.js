// Hook-side helpers for the review endpoints (reviews.pb.js). PocketBase/goja only.
var S = require('./taskStore.js');
var texts = require('./texts.js');
var mailer = require('./mailer.js');

function jsonOf(rec, field) {
  var s = rec.getString(field);
  return s ? JSON.parse(s) : null;
}

function isManager(user) { return user.role === 'admin' || user.role === 'hod'; }

function idList(v) {
  return (Array.isArray(v) ? v : []).filter(function (x) { return typeof x === 'string' && x; });
}

// Validates {filters, present} from a request. HOD chairs are limited to their own department
// (an empty list means "my department"); admin is unrestricted. Returns {filters, present} or a refusal.
function parseInput(user, b) {
  var f = b.filters && typeof b.filters === 'object' && !Array.isArray(b.filters) ? b.filters : {};
  var departments = idList(f.departments);
  if (user.role === 'hod') {
    if (departments.length === 0) departments = [user.department];
    else if (departments.some(function (d) { return d !== user.department; })) {
      return S.fail(403, 'filters', 'You can only review your own department');
    }
  }
  var filters = {
    departments: departments,
    category: S.blank(f.category) ? '' : String(f.category),
    priority: S.blank(f.priority) ? '' : String(f.priority),
    assigner: S.blank(f.assigner) ? '' : String(f.assigner),
    includeWaiting: !!f.includeWaiting,
    includeDone: !!f.includeDone,
    absent: idList(f.absent),
  };
  if (filters.priority && ['P1', 'P2', 'P3'].indexOf(filters.priority) < 0) return S.fail(400, 'filters', 'Unknown priority');
  return { filters: filters, present: idList(b.present) };
}

// Review of the request, which must belong to the user and be open (unless allowClosed).
function loadReview(c, id, allowClosed) {
  var rec;
  try { rec = c.app.findRecordById('reviews', id); } catch (err) { return S.fail(404, 'id', 'Review not found'); }
  if (rec.getString('chair') !== c.user.id) return S.fail(403, 'actor', 'Only the chair can change this review');
  if (!allowClosed && rec.getString('closed')) return S.fail(400, 'review', 'This review is closed');
  return { rec: rec };
}

// Everything recorded under the review: attendance and every event with this review id.
function buildSummary(app, review, today) {
  var cache = {};
  var get = function (coll, id) {
    var k = coll + id;
    if (!cache[k]) cache[k] = app.findRecordById(coll, id);
    return cache[k];
  };
  var person = function (id) {
    var u = get('users', id);
    return { id: id, name: u.getString('name'), department: get('departments', u.getString('department')).getString('name') };
  };
  var presentIds = idList(jsonOf(review, 'present'));
  var events = app.findRecordsByFilter('task_events', 'review = {:r}', 'created', 0, 0, { r: review.id }).map(function (ev) {
    var task = get('tasks', ev.getString('task'));
    var owner = task.getString('owner');
    return {
      id: ev.id, taskId: task.id, code: task.getString('code'), title: task.getString('title'),
      restricted: get('categories', task.getString('category')).getBool('restricted'),
      ownerId: owner, ownerName: owner ? get('users', owner).getString('name') : '',
      type: ev.getString('type'), source: ev.getString('source'),
      actorName: get('users', ev.getString('actor')).getString('name'),
      at: ev.getString('created'), data: jsonOf(ev, 'data') || {},
    };
  });
  var absentIds = [];
  events.forEach(function (ev) {
    if (ev.ownerId && presentIds.indexOf(ev.ownerId) < 0 && absentIds.indexOf(ev.ownerId) < 0) absentIds.push(ev.ownerId);
  });
  return withCounts({
    date: today,
    chair: person(review.getString('chair')),
    present: presentIds.map(person),
    absent: absentIds.map(person),
    filters: jsonOf(review, 'filters') || {},
    presetName: review.getString('preset_name'),
    events: events,
  });
}

function withCounts(summary) {
  var events = summary.events;
  var tasks = {};
  events.forEach(function (ev) { tasks[ev.taskId] = true; });
  summary.counts = {
    tasks: Object.keys(tasks).length,
    newTasks: events.filter(function (x) { return x.type === 'created'; }).length,
    nextActions: events.filter(function (x) { return x.type === 'review_entry' && x.data.nextAction; }).length,
    targetChanges: events.filter(function (x) { return x.type === 'target_change'; }).length,
    remarks: events.filter(function (x) { return x.type === 'review_remark'; }).length,
  };
  return summary;
}

// Minutes as the user may see them: restricted entries (and absentees known only from them)
// are left out unless the user is admin or has Manpower access. Counts follow what is shown.
function visibleSummary(summary, user) {
  if (!summary || !summary.events) return null;
  if (user.role === 'admin' || user.manpower_access) return summary;
  var events = summary.events.filter(function (ev) { return !ev.restricted; });
  var owners = {};
  events.forEach(function (ev) { owners[ev.ownerId] = true; });
  var out = {};
  for (var k in summary) out[k] = summary[k];
  out.events = events;
  out.absent = (summary.absent || []).filter(function (p) { return owners[p.id]; });
  return withCounts(out);
}

// Admin sees every review; an HOD those they chaired or attended (as the collection rule).
function canSee(rec, user) {
  if (user.role === 'admin') return true;
  if (user.role !== 'hod') return false;
  return rec.getString('chair') === user.id || idList(jsonOf(rec, 'present')).indexOf(user.id) >= 0;
}

function reviewBody(rec, user) {
  return {
    id: rec.id, chair: rec.getString('chair'), preset_name: rec.getString('preset_name'),
    filters: jsonOf(rec, 'filters') || {}, present: idList(jsonOf(rec, 'present')),
    started: rec.getString('started'), closed: rec.getString('closed'),
    summary: visibleSummary(jsonOf(rec, 'summary'), user),
  };
}

// R5: one mail per owner discussed (absentees whose tasks changed included). Only when SMTP is on.
function sendR5(app, summary, today) {
  var url = mailer.appUrl(app);
  var owners = [];
  summary.events.forEach(function (ev) { if (ev.ownerId && owners.indexOf(ev.ownerId) < 0) owners.push(ev.ownerId); });
  var sent = 0;
  owners.forEach(function (id) {
    try {
      var u = app.findRecordById('users', id);
      if (!u.getBool('active')) return;
      var mine = summary.events.filter(function (ev) { return ev.ownerId === id; });
      var m = texts.buildReviewSummary(u.getString('name'), summary.chair.name, today, mine, url);
      if (mailer.sendMail(app, u.email(), m.subject, m.text, m.html)) sent++;
    } catch (err) {
      console.log('tt: R5 mail to ' + id + ' failed: ' + err);
    }
  });
  return sent;
}

module.exports = { visibleSummary: visibleSummary, canSee: canSee, reviewBody: reviewBody, jsonOf: jsonOf, isManager: isManager, parseInput: parseInput, loadReview: loadReview, buildSummary: buildSummary, sendR5: sendR5 };
