// Hook-side helpers for the task endpoints (tasks.pb.js). PocketBase/goja only: uses the
// $app/$os globals and reads the clock, unlike the shared rule libs next to it.
var dates = require('./dates.js');
var sorting = require('./sorting.js');

var OPEN_STATES = ['open', 'in_progress', 'waiting'];
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isOpen(status) { return OPEN_STATES.indexOf(status) >= 0; }
function blank(v) { return v === undefined || v === null || String(v).trim() === ''; }
function fail(status, field, msg) { return { status: status, errors: [{ field: field, msg: msg }] }; }
function invalid(errors) { return { status: 400, errors: errors }; }

// "today" in IST. Tests pin it with X-TT-Today, honoured only when TT_TEST_CLOCK=1.
function todayFor(e) {
  if ($os.getenv('TT_TEST_CLOCK') === '1') {
    var h = e.request.header.get('X-TT-Today');
    if (DATE_RE.test(h || '')) return h;
  }
  return dates.todayIST(Date.now());
}

// 'YYYY-MM-DD hh:mm:ss.sssZ' -> 'YYYY-MM-DD' (date fields are stored at UTC midnight).
function dateOnly(s) { return s ? String(s).slice(0, 10) : ''; }

// Autodate (real instant) -> IST calendar date.
function istDate(s) {
  if (!s) return '';
  return dates.todayIST(Date.parse(String(s).replace(' ', 'T')));
}

function jsArray(slice) {
  var out = [];
  for (var i = 0; slice && i < slice.length; i++) out.push(String(slice[i]));
  return out;
}

function json(rec, field) {
  var s = rec.getString(field);
  return s ? JSON.parse(s) : null;
}

// Task record -> plain object with the field names the shared libs expect.
function plainTask(rec) {
  return {
    id: rec.id,
    status: rec.getString('status'),
    owner: rec.getString('owner'),
    assigner: rec.getString('assigner'),
    support: jsArray(rec.getStringSlice('support')),
    priority: rec.getString('priority'),
    original_target: dateOnly(rec.getString('original_target')),
    current_target: dateOnly(rec.getString('current_target')),
    target_changes: rec.getInt('target_changes'),
    status_since: dateOnly(rec.getString('status_since')),
    last_updated: dateOnly(rec.getString('last_updated')),
    next_action_date: dateOnly(rec.getString('next_action_date')),
    rank_override: rec.getInt('rank_override'),
    created: istDate(rec.getString('created')),
  };
}

function loadSettings(app) {
  var rec = app.findAllRecords('settings')[0];
  return {
    windows: json(rec, 'windows'),
    max_days: rec.getInt('max_days'),
    active_count: rec.getInt('active_count'),
    load_warning: rec.getInt('load_warning'),
    commitment_target: rec.getInt('commitment_target'),
    escalate_multiplier: rec.getInt('escalate_multiplier'),
    e1_days: json(rec, 'e1_days'),
    e4_days: rec.getInt('e4_days'),
    f2_days: rec.getInt('f2_days'),
    f3_days: rec.getInt('f3_days'),
  };
}

// Authenticated, active app user (not a superuser). Returns {user} or {status, errors}.
// Users who still have to set their own password are refused unless opts.allowMustChange.
function requireUser(e, opts) {
  var a = e.auth;
  if (!a) return fail(401, 'auth', 'Sign in first');
  if (a.collection().name !== 'users' || !a.getBool('active')) return fail(403, 'auth', 'Not allowed');
  if (a.getBool('locked')) return fail(403, 'auth', 'Account locked. Contact the admin.');
  var must = a.getBool('must_change_password');
  if (must && !(opts && opts.allowMustChange)) return fail(403, 'auth', 'Set a new password first');
  return { user: { id: a.id, role: a.getString('role'), department: a.getString('department'), manpower_access: a.getBool('manpower_access'), must_change_password: must } };
}

// Loads a task the request's user may see (tasks viewRule), else null.
function findVisibleTask(app, e, id) {
  var rec;
  try {
    rec = app.findRecordById('tasks', id);
  } catch (err) {
    return null;
  }
  var rule = app.findCollectionByNameOrId('tasks').viewRule;
  if (rule === null || rule === undefined) return null;
  return app.canAccessRecord(rec, e.requestInfo(), rule) ? rec : null;
}

function addEvent(app, taskId, actorId, type, source, data, reviewId) {
  var ev = new Record(app.findCollectionByNameOrId('task_events'));
  ev.set('task', taskId);
  ev.set('actor', actorId);
  ev.set('type', type);
  ev.set('source', source);
  if (reviewId) ev.set('review', reviewId);
  ev.set('data', data || {});
  app.save(ev);
  return ev;
}

function openTasksOf(app, ownerId) {
  return app.findRecordsByFilter('tasks',
    'owner = {:o} && (status = "open" || status = "in_progress" || status = "waiting")', '', 0, 0, { o: ownerId });
}

// Rule 8.8 cache: rewrite `rank` for the owner's open tasks; their other tasks get 0.
function refreshRanks(app, ownerId, today, settings) {
  if (!ownerId) return;
  var recs = app.findRecordsByFilter('tasks',
    'owner = {:o} && (status = "open" || status = "in_progress" || status = "waiting" || rank != 0)',
    '', 0, 0, { o: ownerId });
  var plain = recs.map(plainTask);
  var ranks = {};
  sorting.rankOwnerTasks(plain, today, settings).forEach(function (r) { ranks[r.id] = r.rank; });
  recs.forEach(function (rec) {
    var rank = ranks[rec.id] || 0;
    if (rec.getInt('rank') !== rank) {
      rec.set('rank', rank);
      app.save(rec);
    }
  });
}

// Latest pending next action of a task (record) or null.
function pendingNextAction(app, taskId) {
  var list = app.findRecordsByFilter('next_actions', 'task = {:t} && outcome = "pending"', '-created', 1, 0, { t: taskId });
  return list.length ? list[0] : null;
}

// Marks the task's pending next action(s) `replaced` (task closed, dropped or reassigned),
// so they do not count as due-not-kept in commitment kept %.
function retirePendingNextActions(app, taskId, today) {
  app.findRecordsByFilter('next_actions', 'task = {:t} && outcome = "pending"', '', 0, 0, { t: taskId })
    .forEach(function (na) {
      na.set('outcome', 'replaced');
      na.set('marked_on', today);
      app.save(na);
    });
}

// On reassign: a pending next action whose date has passed was missed (not kept, logged as a
// commitment event); one still in the future is superseded (replaced).
function settlePendingOnReassign(app, taskId, actorId, today) {
  app.findRecordsByFilter('next_actions', 'task = {:t} && outcome = "pending"', '', 0, 0, { t: taskId })
    .forEach(function (na) {
      var due = dateOnly(na.getString('due'));
      var outcome = due < today ? 'not_kept' : 'replaced';
      na.set('outcome', outcome);
      na.set('marked_on', today);
      app.save(na);
      if (outcome === 'not_kept') {
        addEvent(app, taskId, actorId, 'commitment', 'assigner',
          { nextActionId: na.id, text: na.getString('text'), due: due, outcome: outcome, auto: 'reassign' });
      }
    });
}

// True when the user may hold tasks in a restricted (Manpower) category.
function hasRestrictedAccess(userRec) {
  return userRec.getBool('manpower_access') || userRec.getString('role') === 'admin';
}

// Runs fn(ctx) in one transaction and turns its result into a response.
// fn returns {status, errors} to refuse (nothing is written before refusing) or
// {body, after?} on success; `after` runs once the transaction has committed.
function run(e, fn, opts) {
  var auth = requireUser(e, opts);
  if (auth.errors) return e.json(auth.status, { errors: auth.errors });
  var ctx = { e: e, user: auth.user, today: todayFor(e), body: e.requestInfo().body || {} };
  var out = null;
  $app.runInTransaction(function (tx) {
    ctx.app = tx;
    ctx.settings = loadSettings(tx);
    out = fn(ctx);
  });
  if (out.errors) return e.json(out.status, { errors: out.errors });
  if (out.after) {
    try { out.after(); } catch (err) { console.log('tt: after-commit step failed: ' + err); }
  }
  return e.json(200, out.body);
}

// Like run, for /api/tt/tasks/{id}/...: loads the visible task inside the transaction
// (404 otherwise) and passes it as ctx.task (record) and ctx.t (plain object).
function runOnTask(e, fn) {
  var id = e.request.pathValue('id');
  return run(e, function (ctx) {
    var rec = findVisibleTask(ctx.app, e, id);
    if (!rec) return fail(404, 'id', 'Task not found');
    ctx.task = rec;
    ctx.t = plainTask(rec);
    return fn(ctx);
  });
}

// Standard success body: the task as stored after rank refresh.
function taskBody(app, id, extra) {
  var body = { task: app.findRecordById('tasks', id) };
  for (var k in extra || {}) body[k] = extra[k];
  return body;
}

module.exports = {
  OPEN_STATES: OPEN_STATES,
  DATE_RE: DATE_RE,
  isOpen: isOpen,
  blank: blank,
  fail: fail,
  invalid: invalid,
  todayFor: todayFor,
  dateOnly: dateOnly,
  istDate: istDate,
  plainTask: plainTask,
  loadSettings: loadSettings,
  requireUser: requireUser,
  findVisibleTask: findVisibleTask,
  addEvent: addEvent,
  openTasksOf: openTasksOf,
  refreshRanks: refreshRanks,
  pendingNextAction: pendingNextAction,
  retirePendingNextActions: retirePendingNextActions,
  settlePendingOnReassign: settlePendingOnReassign,
  hasRestrictedAccess: hasRestrictedAccess,
  run: run,
  runOnTask: runOnTask,
  taskBody: taskBody,
  json: json
};
