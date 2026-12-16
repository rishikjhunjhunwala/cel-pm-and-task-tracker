/// <reference path="../pb_data/types.d.ts" />
// Team dashboard (Spec Rev 1 §11). Admin: any departments; HOD: own department only.
// Manpower (restricted) tasks, and the restricted part of snapshots, only for Admin / manpower access.

routerAdd('GET', '/api/tt/dashboard', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const D = require(__hooks + '/lib/dashboardStore.js');
  const metrics = require(__hooks + '/lib/metrics.js');
  return S.run(e, (c) => {
    const role = c.user.role;
    if (role !== 'admin' && role !== 'hod') return S.fail(403, 'actor', 'Only Admin and HODs can see the dashboard');
    let ids = String(e.request.url.query().get('departments') || '').split(',').map((x) => x.trim()).filter((x) => x);
    if (role === 'hod') {
      if (ids.length === 0) ids = [c.user.department];
      else if (ids.some((x) => x !== c.user.department)) return S.fail(403, 'departments', 'You can only see your own department');
    }
    const user = c.app.findRecordById('users', c.user.id);
    const restricted = S.hasRestrictedAccess(user);
    const departments = c.app.findAllRecords('departments').map((d) => ({ id: d.id, name: d.getString('name') }));
    const tasks = D.loadTasks(c.app).filter((t) => (restricted || !t.restricted) && (ids.length === 0 || ids.indexOf(t.department) >= 0));
    const nextActions = D.loadNextActions(c.app, tasks);
    const snapshots = D.loadSnapshots(c.app);
    if (!restricted) {
      snapshots.forEach((s) => {
        const deps = (s.data && s.data.departments) || {};
        Object.keys(deps).forEach((k) => { delete deps[k].r; });
      });
    }
    const dash = metrics.buildDashboard(tasks, nextActions, snapshots, c.today, c.settings, ids, departments);
    dash.today = c.today;
    dash.departments = ids;
    return { body: dash };
  });
});

// Superuser only: store the weekly snapshot as the Monday job would on `today` (default: today in IST).
routerAdd('POST', '/api/tt/admin/run-weekly', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const D = require(__hooks + '/lib/dashboardStore.js');
  const R = require(__hooks + '/lib/notifyRun.js');
  const today = e.request.url.query().get('today') || S.todayFor(e);
  if (!S.DATE_RE.test(today)) return e.json(400, { errors: [{ field: 'today', msg: 'Use YYYY-MM-DD' }] });
  const snap = D.writeSnapshot($app, today);
  R.refreshAllRanks($app, today, S.loadSettings($app));
  return e.json(200, { week: snap.week });
}, $apis.requireSuperuserAuth());
