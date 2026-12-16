// Overdue and update-status metrics. ES2015 CommonJS (goja-safe); dates are 'YYYY-MM-DD'.
var dates = require('./dates.js');

var OPEN = { open: true, in_progress: true, waiting: true };

function daysOverdue(task, today) {
  if (task.status === 'closed' || task.status === 'dropped') return 0;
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

module.exports = {
  daysOverdue: daysOverdue,
  overdueBucket: overdueBucket,
  updateStatus: updateStatus,
  commitmentKept: commitmentKept
};
