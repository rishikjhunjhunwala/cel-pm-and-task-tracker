/// <reference path="../pb_data/types.d.ts" />
// Thresholds are used in date arithmetic by every task endpoint, so a bad value would break
// task creation for everyone. Refuse anything but whole numbers in range, whoever writes it.
onRecordUpdateRequest((e) => {
  const bad = (name) => { throw new BadRequestError('Setting "' + name + '" is not valid'); };
  const whole = (v, max) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 1 && v <= max;
  const rec = e.record;
  const obj = (name) => {
    let v = null;
    try { v = JSON.parse(rec.getString(name)); } catch (err) { v = null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad(name);
    ['P1', 'P2', 'P3'].forEach((p) => { if (!whole(v[p], 365)) bad(name); });
  };
  obj('windows');
  obj('e1_days');
  ['escalate_multiplier', 'max_days', 'active_count', 'load_warning', 'e4_days', 'f2_days', 'f3_days'].forEach((n) => {
    if (!whole(rec.get(n), 365)) bad(n);
  });
  if (!whole(rec.get('commitment_target'), 100)) bad('commitment_target');
  e.next();
}, 'settings');
