/// <reference path="../pb_data/types.d.ts" />
// Account support (Task 7):
// - a user who still has to set their own password (must_change_password) sees no tasks,
//   events, next actions or attachments (spec 3.2: before any screen);
// - lockout / temp-password bookkeeping fields are hidden from non-superuser API reads.
const GATE = ' && @request.auth.must_change_password = false';
const HIDDEN = ['failed_logins', 'locked', 'temp_password_expires', 'must_change_password'];

migrate((app) => {
  for (const n of ['tasks', 'task_events', 'next_actions', 'attachments']) {
    const c = app.findCollectionByNameOrId(n);
    c.listRule = c.listRule + GATE;
    c.viewRule = c.viewRule + GATE;
    if (n === 'attachments') c.createRule = c.createRule + GATE;
    app.save(c);
  }
  const users = app.findCollectionByNameOrId('users');
  HIDDEN.forEach((f) => { users.fields.getByName(f).hidden = true; });
  app.save(users);
}, (app) => {
  const strip = (r) => (r && r.endsWith(GATE) ? r.slice(0, -GATE.length) : r);
  const users = app.findCollectionByNameOrId('users');
  HIDDEN.forEach((f) => { users.fields.getByName(f).hidden = false; });
  app.save(users);
  for (const n of ['tasks', 'task_events', 'next_actions', 'attachments']) {
    const c = app.findCollectionByNameOrId(n);
    c.listRule = strip(c.listRule);
    c.viewRule = strip(c.viewRule);
    if (n === 'attachments') c.createRule = strip(c.createRule);
    app.save(c);
  }
});
