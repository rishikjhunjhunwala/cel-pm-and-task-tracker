// Review sort and per-owner ranking. ES2015 CommonJS (goja-safe); dates are 'YYYY-MM-DD'.
var dates = require('./dates.js');
var metrics = require('./metrics.js');

var OPEN = { open: true, in_progress: true, waiting: true };

function reviewGroup(task, today, settings) {
  if (task.status === 'waiting' || task.status === 'done') return 5;
  if (metrics.daysOverdue(task, today) > 0) return 1;
  if (metrics.updateStatus(task, today, settings) === 'late') return 2;
  var out = dates.diffDays(task.current_target, today);
  if (out >= 0 && out <= 7) return 3;
  return 4;
}

function cmp(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

function compareForReview(a, b, today, settings) {
  var ga = reviewGroup(a, today, settings);
  var gb = reviewGroup(b, today, settings);
  if (ga !== gb) return ga - gb;
  var r = 0;
  if (ga === 1) {
    r = cmp(a.priority, b.priority) ||
      (metrics.daysOverdue(b, today) - metrics.daysOverdue(a, today));
  } else if (ga === 2) {
    r = cmp(a.priority, b.priority) ||
      cmp(a.last_updated || a.created, b.last_updated || b.created);
  } else if (ga === 3 || ga === 4) {
    r = cmp(a.priority, b.priority) || cmp(a.current_target, b.current_target);
  } else {
    r = cmp(a.status_since, b.status_since);
  }
  return r || cmp(String(a.id), String(b.id));
}

function rankOwnerTasks(tasks, today, settings) {
  var open = [];
  for (var i = 0; i < tasks.length; i++) {
    if (OPEN[tasks[i].status] && tasks[i].owner) open.push(tasks[i]);
  }
  open.sort(function (a, b) {
    var oa = a.rank_override > 0;
    var ob = b.rank_override > 0;
    if (oa && ob && a.rank_override !== b.rank_override) return a.rank_override - b.rank_override;
    if (oa !== ob) return oa ? -1 : 1;
    return compareForReview(a, b, today, settings);
  });
  return open.map(function (t, idx) {
    return { id: t.id, rank: idx + 1, active: idx + 1 <= settings.active_count };
  });
}

module.exports = {
  reviewGroup: reviewGroup,
  compareForReview: compareForReview,
  rankOwnerTasks: rankOwnerTasks
};
