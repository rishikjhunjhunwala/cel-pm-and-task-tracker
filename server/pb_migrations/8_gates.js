/// <reference path="../pb_data/types.d.ts" />
// Final review fixes:
// - the admin write rules of 1_collections (settings, departments, review_presets) and the users
//   list/view rule also refuse locked users and users who still must change their password
//   (same gate as 7_admin; token refresh is gated in users.pb.js);
// - task_events gets the `edit` type (assigner edits title / done means / priority / support / tags);
// - reviews.summary is hidden from the collection API: minutes are served by GET /api/tt/reviews,
//   which leaves out restricted (Manpower) entries for callers without access.
const GATE = ' && @request.auth.locked = false && @request.auth.must_change_password = false';
const RULES = [
  ['settings', ['updateRule']],
  ['departments', ['updateRule']],
  ['review_presets', ['updateRule']],
  ['users', ['listRule', 'viewRule']],
];

migrate((app) => {
  RULES.forEach(([name, keys]) => {
    const c = app.findCollectionByNameOrId(name);
    keys.forEach((k) => { c[k] = c[k] + GATE; });
    app.save(c);
  });

  const events = app.findCollectionByNameOrId('task_events');
  const type = events.fields.getByName('type');
  if (type.values.indexOf('edit') < 0) type.values = type.values.concat(['edit']);
  app.save(events);

  const reviews = app.findCollectionByNameOrId('reviews');
  reviews.fields.getByName('summary').hidden = true;
  app.save(reviews);
}, (app) => {
  const reviews = app.findCollectionByNameOrId('reviews');
  reviews.fields.getByName('summary').hidden = false;
  app.save(reviews);

  const events = app.findCollectionByNameOrId('task_events');
  const type = events.fields.getByName('type');
  type.values = type.values.filter((v) => v !== 'edit');
  app.save(events);

  const strip = (r) => (r && r.endsWith(GATE) ? r.slice(0, -GATE.length) : r);
  RULES.forEach(([name, keys]) => {
    const c = app.findCollectionByNameOrId(name);
    keys.forEach((k) => { c[k] = strip(c[k]); });
    app.save(c);
  });
});
