// Email subjects and bodies. ES2015 CommonJS (goja-safe), pure.
var dates = require('./dates.js');
var metrics = require('./metrics.js');

var LABELS = {
  R1: 'Your open task', R1a: 'Needs your attention', R2: 'Target in 2 days', R3: 'Target is today',
  R4: 'Update needed', R6: 'Target date changed', F1: 'Target passed yesterday', F2: 'Done, awaiting verification',
  F3: 'Waiting too long', E1: 'Escalation: overdue', E3: 'Escalation: no update', E4: 'Escalation: breakdown open too long'
};
var GROUPS = [
  { id: 'overdue', title: 'Overdue' },
  { id: 'target', title: 'Target date' },
  { id: 'update', title: 'Update due' },
  { id: 'monday', title: 'Monday list' }
];
var TARGET_CODES = { R2: true, R3: true, R6: true, F1: true };
var UPDATE_CODES = { R4: true, F2: true, F3: true, E3: true, E4: true };

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function indexTasks(tasks) {
  var by = {};
  for (var i = 0; i < tasks.length; i++) by[tasks[i].id] = tasks[i];
  return by;
}

function groupOf(item, task, today) {
  if (item.code === 'E1' || (metrics.daysOverdue(task, today) > 0 && !UPDATE_CODES[item.code])) return 'overdue';
  if (TARGET_CODES[item.code]) return 'target';
  if (UPDATE_CODES[item.code]) return 'update';
  return 'monday';
}

function lineFor(item, task, today, appUrl) {
  var bits = [(LABELS[item.code] || item.code) + (item.reason ? ' (' + item.reason + ')' : '')];
  var od = metrics.daysOverdue(task, today);
  if (od > 0) bits.push('+' + od + ' days overdue');
  if (task.current_target) bits.push('target ' + dates.fmt(task.current_target));
  var url = appUrl + '/t/' + task.code;
  return { text: '[' + item.code + '] ' + task.code + ' ' + task.title + ' - ' + bits.join(', ') + '\n    ' + url,
    html: '<li><strong>' + esc(task.code) + '</strong> ' + esc(task.title) + ' &mdash; ' + esc(bits.join(', ')) +
      ' (<a href="' + esc(url) + '">' + esc(url) + '</a>)</li>' };
}

function render(heading, groups) {
  var text = heading + '\n';
  var html = '<p>' + esc(heading) + '</p>';
  groups.forEach(function (g) {
    text += '\n' + g.title + '\n' + g.lines.map(function (l) { return '  ' + l.text; }).join('\n') + '\n';
    html += '<h3>' + esc(g.title) + '</h3><ul>' + g.lines.map(function (l) { return l.html; }).join('') + '</ul>';
  });
  return { text: text, html: html };
}

function group(items, tasks, today, appUrl) {
  var by = indexTasks(tasks);
  var buckets = {};
  items.forEach(function (it) {
    var t = by[it.taskId];
    if (!t) return;
    var g = groupOf(it, t, today);
    (buckets[g] = buckets[g] || []).push(lineFor(it, t, today, appUrl));
  });
  return GROUPS.filter(function (g) { return buckets[g.id]; })
    .map(function (g) { return { title: g.title, lines: buckets[g.id] }; });
}

// Daily digest for one user. appUrl: base URL used for /t/<code> links.
function buildDigest(userId, items, tasks, today, appUrl) {
  var mine = items.filter(function (i) { return i.to === userId; });
  var r = render('Your tasks for ' + dates.fmt(today), group(mine, tasks, today, appUrl || ''));
  return { subject: 'CEL Task Tracker · ' + mine.length + ' items · ' + dates.fmt(today), text: r.text, html: r.html };
}

// Immediate escalation mail (E1, E3, E4) for one user.
function buildImmediate(userId, items, tasks, today, appUrl) {
  var mine = items.filter(function (i) { return i.to === userId; });
  var r = render('Escalations on ' + dates.fmt(today), group(mine, tasks, today, appUrl || ''));
  var first = mine.length === 1 ? ' · ' + (LABELS[mine[0].code] || mine[0].code) : '';
  return { subject: 'CEL Task Tracker · ' + mine.length + (mine.length === 1 ? ' escalation' : ' escalations') + first,
    text: r.text, html: r.html };
}

// One line of text describing a review event ({type, data}), shared by the R5 mail.
function reviewLines(ev) {
  var d = ev.data || {};
  var out = [];
  if (ev.type === 'created') {
    out.push('New task assigned to you: ' + d.priority + ', target ' + dates.fmt(d.target) + '. Done means: ' + d.doneMeans);
  } else if (ev.type === 'review_remark') out.push('Remark: ' + d.remark);
  else if (ev.type === 'target_change') {
    out.push('Target date changed ' + dates.fmt(d.old) + ' to ' + dates.fmt(d.new) + ' (change ' + d.changeNo + '): ' + d.remark);
  } else if (ev.type === 'review_entry') {
    if (d.nextAction) out.push('Agreed next action: ' + d.nextAction + ' by ' + dates.fmt(d.nextActionDate));
    if (d.priority) out.push('Priority ' + d.priority.from + ' to ' + d.priority.to);
    if (d.rankOverride) out.push('Rank override ' + (d.rankOverride.from || 'none') + ' to ' + (d.rankOverride.to || 'none'));
  }
  return out;
}

// R5: review summary for one owner. entries: summary events of this owner's tasks.
function buildReviewSummary(ownerName, chairName, today, entries, appUrl) {
  var byTask = {};
  var order = [];
  entries.forEach(function (ev) {
    if (!byTask[ev.taskId]) { byTask[ev.taskId] = { code: ev.code, title: ev.title, lines: [] }; order.push(ev.taskId); }
    byTask[ev.taskId].lines = byTask[ev.taskId].lines.concat(reviewLines(ev));
  });
  var heading = 'Review meeting on ' + dates.fmt(today) + ' chaired by ' + chairName + '. Your tasks discussed:';
  var text = 'Hello ' + ownerName + ',\n\n' + heading + '\n';
  var html = '<p>Hello ' + esc(ownerName) + ',</p><p>' + esc(heading) + '</p><ul>';
  order.forEach(function (id) {
    var t = byTask[id];
    var url = appUrl + '/t/' + t.code;
    text += '\n' + t.code + ' ' + t.title + '\n' + t.lines.map(function (l) { return '  - ' + l; }).join('\n') + '\n  ' + url + '\n';
    html += '<li><strong>' + esc(t.code) + '</strong> ' + esc(t.title) + '<ul>' +
      t.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' +
      '<a href="' + esc(url) + '">' + esc(url) + '</a></li>';
  });
  html += '</ul>';
  return { subject: 'CEL Task Tracker · Review summary · ' + dates.fmt(today), text: text, html: html };
}

module.exports = { buildDigest: buildDigest, buildImmediate: buildImmediate, buildReviewSummary: buildReviewSummary, reviewLines: reviewLines };
