// Notification rules (reminders, follow-ups, escalations). ES2015 CommonJS (goja-safe), pure:
// "today" ('YYYY-MM-DD') and everything else is passed in. See the rule table in the Task 8 brief.
var dates = require('./dates.js');
var metrics = require('./metrics.js');
var sorting = require('./sorting.js');

var OPEN = { open: true, in_progress: true, waiting: true };
var IMMEDIATE = { E1: true, E3: true, E4: true };

// input: {tasks, nextActions, events, users, settings, today, log:Set<string>, breakdownCategoryId}
//   tasks: plain tasks (taskStore.plainTask) plus code, title, category
//   events: [{task, type, date:'YYYY-MM-DD'}]  users: [{id, role, active, email}]
// Returns [{to, code, taskId, key, immediate, reason?}]. Key = code|task|date-or-cycle|user.
function computeNotifications(input) {
  var today = input.today;
  var settings = input.settings;
  var log = input.log || new Set();
  var out = [];
  var seen = {};

  var userById = {};
  var admins = [];
  input.users.forEach(function (u) {
    if (!u.active || !u.email) return;
    userById[u.id] = u;
    if (u.role === 'admin') admins.push(u.id);
  });

  function emit(code, task, cycle, recipients, reason) {
    recipients.forEach(function (to) {
      if (!to || !userById[to]) return;
      var key = code + '|' + task.id + '|' + cycle + '|' + to;
      if (seen[key] || log.has(key)) return;
      seen[key] = true;
      var item = { to: to, code: code, taskId: task.id, key: key, immediate: !!IMMEDIATE[code] };
      if (reason) item.reason = reason;
      out.push(item);
    });
  }
  function owners(t) { return t.owner ? [t.owner] : []; }
  function withAssigner(t, list) { return t.assigner && list.indexOf(t.assigner) < 0 ? list.concat([t.assigner]) : list; }

  // Active = the owner's top active_count open tasks (computed now, not the stored cache).
  var byOwner = {};
  input.tasks.forEach(function (t) {
    if (t.owner && OPEN[t.status]) (byOwner[t.owner] = byOwner[t.owner] || []).push(t);
  });
  var active = {};
  Object.keys(byOwner).forEach(function (o) {
    sorting.rankOwnerTasks(byOwner[o], today, settings).forEach(function (r) { if (r.active) active[r.id] = true; });
  });

  var yesterday = dates.addDays(today, -1);
  var changedYesterday = {};
  (input.events || []).forEach(function (ev) {
    if (ev.type === 'target_change' && ev.date === yesterday) changedYesterday[ev.task] = true;
  });
  var monday = dates.isMonday(today);

  input.tasks.forEach(function (t) {
    var open = !!OPEN[t.status];
    var self = !!t.owner && t.owner === t.assigner;
    var overdue = metrics.daysOverdue(t, today);

    if (monday && open && t.owner) emit('R1', t, today, [t.owner]);
    if (monday && t.assigner) {
      var reason = '';
      if (open && !t.owner) reason = 'unassigned';
      else if (open && overdue > 0) reason = 'overdue';
      else if (open && t.current_target < today) reason = 'target passed';
      else if (open && metrics.updateStatus(t, today, settings) === 'late') reason = 'update late';
      else if (t.status === 'done') reason = 'done, pending verification';
      if (reason) emit('R1a', t, today, [t.assigner], reason);
    }
    if (open && t.owner) {
      if (dates.diffDays(t.current_target, today) === 2) emit('R2', t, today, [t.owner]);
      if (t.current_target === today) emit('R3', t, today, [t.owner]);
      if (active[t.id] && metrics.updateStatus(t, today, settings) !== 'on_time') emit('R4', t, today, [t.owner]);
      if (changedYesterday[t.id]) emit('R6', t, today, [t.owner]);
    }
    if (!self) {
      if (open && dates.diffDays(today, t.current_target) === 1) emit('F1', t, today, withAssigner(t, owners(t)));
      if (t.status === 'done' && dates.diffDays(today, t.status_since) === settings.f2_days + 1) {
        emit('F2', t, today, [t.assigner]);
      }
      if (t.status === 'waiting' && dates.diffDays(today, t.status_since) === settings.f3_days + 1) {
        emit('F3', t, today, withAssigner(t, owners(t)));
      }
    }
    var adminAndAssigner = withAssigner(t, admins.slice());
    if (open && overdue > (settings.e1_days[t.priority] || 0)) emit('E1', t, 'once', adminAndAssigner);
    if (active[t.id]) {
      var since = t.last_updated || t.created;
      if (dates.diffDays(today, since) >= settings.escalate_multiplier * settings.windows[t.priority]) {
        emit('E3', t, since, adminAndAssigner);
      }
    }
    if (open && input.breakdownCategoryId && t.category === input.breakdownCategoryId &&
        dates.diffDays(today, t.created) > settings.e4_days) {
      emit('E4', t, 'once', admins);
    }
  });
  return out;
}

module.exports = { computeNotifications: computeNotifications };
