/// <reference path="../pb_data/types.d.ts" />
// Defence in depth: a locked user's existing token sees nothing (sign-in already refuses them).
const GATE = ' && @request.auth.locked = false';

migrate((app) => {
  for (const n of ['tasks', 'task_events', 'next_actions', 'attachments']) {
    const c = app.findCollectionByNameOrId(n);
    c.listRule = c.listRule + GATE;
    c.viewRule = c.viewRule + GATE;
    if (n === 'attachments') c.createRule = c.createRule + GATE;
    app.save(c);
  }
}, (app) => {
  const strip = (r) => (r && r.endsWith(GATE) ? r.slice(0, -GATE.length) : r);
  for (const n of ['tasks', 'task_events', 'next_actions', 'attachments']) {
    const c = app.findCollectionByNameOrId(n);
    c.listRule = strip(c.listRule);
    c.viewRule = strip(c.viewRule);
    if (n === 'attachments') c.createRule = strip(c.createRule);
    app.save(c);
  }
});
