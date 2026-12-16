// Notification jobs. Times are UTC; IST = UTC+5:30.
cronAdd('tt_digest', '30 3 * * *', () => {
  const dates = require(__hooks + '/lib/dates.js');
  require(__hooks + '/lib/notifyRun.js').runDigest($app, dates.todayIST(Date.now()));
});

cronAdd('tt_escalations', '5 * * * *', () => {
  const dates = require(__hooks + '/lib/dates.js');
  require(__hooks + '/lib/notifyRun.js').runImmediate($app, dates.todayIST(Date.now()));
});

// Monday 06:30 IST: rank refresh, then the snapshot of the week that just ended.
cronAdd('tt_weekly', '0 1 * * 1', () => {
  const dates = require(__hooks + '/lib/dates.js');
  const S = require(__hooks + '/lib/taskStore.js');
  const today = dates.todayIST(Date.now());
  require(__hooks + '/lib/notifyRun.js').refreshAllRanks($app, today, S.loadSettings($app));
  require(__hooks + '/lib/dashboardStore.js').writeSnapshot($app, today);
});

// Superuser only: run the digest (default) or the hourly job for a given IST date.
routerAdd('POST', '/api/tt/admin/run-digest', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/notifyRun.js');
  const today = e.request.url.query().get('today') || S.todayFor(e);
  if (!S.DATE_RE.test(today)) return e.json(400, { errors: [{ field: 'today', msg: 'Use YYYY-MM-DD' }] });
  const kind = e.request.url.query().get('kind');
  return e.json(200, kind === 'hourly' ? R.runImmediate($app, today) : R.runDigest($app, today));
}, $apis.requireSuperuserAuth());
