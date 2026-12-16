/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const add = (coll, data) => {
    const rec = new Record(app.findCollectionByNameOrId(coll));
    for (const k in data) rec.set(k, data[k]);
    app.save(rec);
  };

  add('departments', { name: 'Maintenance', shared_visibility: true });
  add('departments', { name: 'Projects', shared_visibility: true });
  for (const n of ['HR', 'Purchase', 'Stores', 'Production', 'Quality']) {
    add('departments', { name: n, shared_visibility: false });
  }

  [
    'Breakdown / RCA', 'Corrective action', 'Improvement', 'Procurement & spares',
    'Reporting & data', 'Manpower', 'Compliance & statutory',
  ].forEach((name, i) => {
    add('categories', { name, kind: 'type', restricted: name === 'Manpower', active: true, sort: i + 1 });
  });

  ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Cast house', 'Finishing', 'Tool room', 'Utilities', 'General']
    .forEach((name, i) => add('areas', { name, sort: i + 1 }));

  add('settings', {
    windows: { P1: 2, P2: 5, P3: 9 }, escalate_multiplier: 2, max_days: 14, active_count: 5,
    load_warning: 10, commitment_target: 80, digest_hour_ist: 9,
    e1_days: { P1: 2, P2: 7, P3: 7 }, e4_days: 15, f2_days: 3, f3_days: 7,
  });
}, (app) => {
  for (const c of ['settings', 'areas', 'categories', 'departments']) {
    app.truncateCollection(app.findCollectionByNameOrId(c));
  }
});
