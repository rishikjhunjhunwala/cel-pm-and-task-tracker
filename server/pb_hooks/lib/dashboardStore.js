// Hook-side data loading for the team dashboard and the weekly snapshot. PocketBase/goja only.
var S = require('./taskStore.js');
var metrics = require('./metrics.js');

// Every task as the dashboard functions expect it, with its category's restricted flag.
function loadTasks(app) {
  var cats = {};
  app.findAllRecords('categories').forEach(function (c) {
    cats[c.id] = { name: c.getString('name'), restricted: c.getBool('restricted') };
  });
  var names = {};
  app.findAllRecords('users').forEach(function (u) { names[u.id] = u.getString('name'); });
  return app.findAllRecords('tasks').map(function (rec) {
    var t = S.plainTask(rec);
    var cat = cats[rec.getString('category')] || { name: '', restricted: false };
    t.code = rec.getString('code');
    t.title = rec.getString('title');
    t.ownerName = names[t.owner] || '';
    t.department = rec.getString('owner_department');
    t.category = cat.name;
    t.restricted = cat.restricted;
    t.waiting_on = rec.getString('waiting_on');
    t.closed_at = S.dateOnly(rec.getString('closed_at'));
    return t;
  });
}

// Next actions of the given tasks, tagged with their task's department and restricted flag.
function loadNextActions(app, tasks) {
  var byId = {};
  tasks.forEach(function (t) { byId[t.id] = t; });
  var out = [];
  app.findAllRecords('next_actions').forEach(function (n) {
    var t = byId[n.getString('task')];
    if (!t) return;
    out.push({ owner: n.getString('owner'), due: S.dateOnly(n.getString('due')), outcome: n.getString('outcome'),
      department: t.department, restricted: t.restricted });
  });
  return out;
}

function loadSnapshots(app) {
  return app.findAllRecords('weekly_snapshots').map(function (r) {
    return { week: r.getString('week'), data: JSON.parse(r.getString('data') || '{}') };
  });
}

// Stores (or updates) the snapshot of the week that ended before `today`. One record per week.
function writeSnapshot(app, today) {
  var tasks = loadTasks(app);
  var snap = metrics.buildSnapshot(tasks, loadNextActions(app, tasks), today);
  var rec;
  try {
    rec = app.findFirstRecordByFilter('weekly_snapshots', 'week = {:w}', { w: snap.week });
  } catch (err) {
    rec = new Record(app.findCollectionByNameOrId('weekly_snapshots'));
    rec.set('week', snap.week);
  }
  rec.set('data', snap.data);
  app.save(rec);
  return snap;
}

module.exports = { loadTasks: loadTasks, loadNextActions: loadNextActions, loadSnapshots: loadSnapshots, writeSnapshot: writeSnapshot };
