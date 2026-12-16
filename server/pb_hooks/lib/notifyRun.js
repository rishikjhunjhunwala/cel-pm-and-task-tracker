// Hook-side runner for the notification engine: loads data, runs lib/notify.js, sends mail,
// writes notification_log. PocketBase/goja only.
var S = require('./taskStore.js');
var dates = require('./dates.js');
var notify = require('./notify.js');
var texts = require('./texts.js');
var mailer = require('./mailer.js');

function gather(app, today) {
  var settings = S.loadSettings(app);
  var tasks = app.findAllRecords('tasks').map(function (rec) {
    var t = S.plainTask(rec);
    t.code = rec.getString('code');
    t.title = rec.getString('title');
    t.category = rec.getString('category');
    return t;
  });
  var users = app.findAllRecords('users').map(function (u) {
    return { id: u.id, role: u.getString('role'), active: u.getBool('active'), email: u.email() };
  });
  var events = app.findRecordsByFilter('task_events', 'type = "target_change"', '', 0, 0).map(function (ev) {
    return { task: ev.getString('task'), type: 'target_change', date: S.istDate(ev.getString('created')) };
  });
  var log = new Set();
  app.findAllRecords('notification_log').forEach(function (r) { log.add(r.getString('key')); });
  var breakdown = '';
  try {
    breakdown = app.findFirstRecordByFilter('categories', 'name = {:n}', { n: 'Breakdown / RCA' }).id;
  } catch (err) { /* category missing: E4 never fires */ }
  return { tasks: tasks, nextActions: [], events: events, users: users, settings: settings, today: today,
    log: log, breakdownCategoryId: breakdown };
}

function byUser(items) {
  var m = {};
  items.forEach(function (i) { (m[i.to] = m[i.to] || []).push(i); });
  return m;
}

// Sends one mail per user; logs only after a successful send. With SMTP off nothing is logged.
function deliver(app, input, items, build) {
  var url = mailer.appUrl(app);
  var emails = {};
  input.users.forEach(function (u) { emails[u.id] = u.email; });
  var groups = byUser(items);
  var res = { items: items.length, mails: 0, failed: 0, smtp: app.settings().smtp.enabled };
  Object.keys(groups).forEach(function (uid) {
    var mine = groups[uid];
    var m = build(uid, mine, input.tasks, input.today, url);
    try {
      if (!mailer.sendMail(app, emails[uid], m.subject, m.text, m.html)) return;
    } catch (err) {
      res.failed++;
      console.log('tt: mail to ' + uid + ' failed: ' + err);
      return;
    }
    res.mails++;
    mine.forEach(function (i) {
      try {
        var rec = new Record(app.findCollectionByNameOrId('notification_log'));
        rec.set('key', i.key);
        rec.set('user', i.to);
        rec.set('code', i.code);
        rec.set('task', i.taskId);
        rec.set('sent', input.today);
        app.save(rec);
      } catch (err) { console.log('tt: log write failed for ' + i.key + ': ' + err); }
    });
  });
  return res;
}

// 09:00 IST digest: every non-immediate item, one mail per user. Also refreshes the rank cache.
function runDigest(app, today) {
  var input = gather(app, today);
  var items = notify.computeNotifications(input).filter(function (i) { return !i.immediate; });
  var res = deliver(app, input, items, texts.buildDigest);
  refreshAllRanks(app, today, input.settings);
  return res;
}

// Hourly: immediate codes (E1, E3, E4) only.
function runImmediate(app, today) {
  var input = gather(app, today);
  var items = notify.computeNotifications(input).filter(function (i) { return i.immediate; });
  return deliver(app, input, items, texts.buildImmediate);
}

function refreshAllRanks(app, today, settings) {
  var seen = {};
  app.findAllRecords('tasks').forEach(function (rec) {
    var o = rec.getString('owner');
    if (o && !seen[o]) { seen[o] = true; S.refreshRanks(app, o, today, settings); }
  });
}

module.exports = { runDigest: runDigest, runImmediate: runImmediate, refreshAllRanks: refreshAllRanks };
