/// <reference path="../pb_data/types.d.ts" />
// Review meeting endpoints (Spec §12). Chair = admin or HOD, one open review per chair.
// Target changes during a review reuse /api/tt/tasks/{id}/target with `reviewId`.

routerAdd('POST', '/api/tt/reviews', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  return S.run(e, (c) => {
    if (!R.isManager(c.user)) return S.fail(403, 'actor', 'Only Admin and HODs can run a review');
    const input = R.parseInput(c.user, c.body);
    if (input.errors) return input;
    const open = c.app.findRecordsByFilter('reviews', 'chair = {:u} && closed = ""', '', 1, 0, { u: c.user.id });
    if (open.length) return S.fail(400, 'review', 'Close your open review first');
    const rec = new Record(c.app.findCollectionByNameOrId('reviews'));
    rec.set('chair', c.user.id);
    rec.set('preset_name', S.blank(c.body.presetName) ? '' : String(c.body.presetName).trim());
    rec.set('filters', input.filters);
    rec.set('present', input.present);
    rec.set('started', c.today);
    c.app.save(rec);
    return { body: { review: c.app.findRecordById('reviews', rec.id) } };
  });
});

routerAdd('POST', '/api/tt/reviews/{id}/entry', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  const dates = require(__hooks + '/lib/dates.js');
  return S.run(e, (c) => {
    const b = c.body;
    const rv = R.loadReview(c, e.request.pathValue('id'), false);
    if (rv.errors) return rv;
    const rec = S.findVisibleTask(c.app, e, String(b.taskId || ''));
    if (!rec) return S.fail(404, 'taskId', 'Task not found');
    const t = S.plainTask(rec);
    if (!S.isOpen(t.status)) return S.fail(400, 'status', 'A ' + t.status + ' task cannot be discussed');

    const hasNext = !S.blank(b.nextAction) || !S.blank(b.nextActionDate);
    const hasPriority = !S.blank(b.priority) && b.priority !== t.priority;
    const hasRank = b.rankOverride !== undefined && b.rankOverride !== null && b.rankOverride !== '' && Number(b.rankOverride) !== t.rank_override;
    const hasRemark = !S.blank(b.remark);
    if (!hasNext && !hasPriority && !hasRank && !hasRemark) return S.fail(400, 'entry', 'Nothing to save');
    if ((hasPriority || hasRank) && !R.isManager(c.user)) return S.fail(403, 'actor', 'Only Admin and HODs can change priority or rank');
    if (hasPriority && ['P1', 'P2', 'P3'].indexOf(b.priority) < 0) return S.fail(400, 'priority', 'Unknown priority');
    const rank = hasRank ? Number(b.rankOverride) : t.rank_override;
    if (hasRank && !(Math.floor(rank) === rank && rank >= 0 && rank <= 99)) return S.fail(400, 'rankOverride', 'Rank must be a whole number from 0 to 99');

    const errors = [];
    const priority = hasPriority ? b.priority : t.priority;
    if (hasNext) {
      if (S.blank(b.nextAction)) errors.push({ field: 'nextAction', msg: 'Next action is required' });
      if (S.blank(b.nextActionDate)) errors.push({ field: 'nextActionDate', msg: 'Next action date is required' });
      else if (!S.DATE_RE.test(String(b.nextActionDate))) errors.push({ field: 'nextActionDate', msg: 'Next action date must be YYYY-MM-DD' });
      else {
        const cap = rules.nextActionCap({ priority: priority, current_target: t.current_target }, c.today, c.settings);
        if (b.nextActionDate < c.today) errors.push({ field: 'nextActionDate', msg: 'Next action date cannot be before today' });
        else if (b.nextActionDate > cap) errors.push({ field: 'nextActionDate', msg: 'Next action date must be on or before ' + dates.fmt(cap) });
      }
      if (!t.owner) errors.push({ field: 'taskId', msg: 'This task has no owner' });
    }
    if (errors.length) return S.invalid(errors);

    const rid = rv.rec.id;
    if (hasRemark) S.addEvent(c.app, t.id, c.user.id, 'review_remark', 'review', { remark: String(b.remark).trim() }, rid);
    const entry = {};
    if (hasNext) {
      const nextAction = String(b.nextAction).trim();
      const pending = S.pendingNextAction(c.app, t.id);
      if (pending) { // superseded, not marked kept / not kept
        pending.set('outcome', 'replaced');
        pending.set('marked_on', c.today);
        c.app.save(pending);
      }
      const na = new Record(c.app.findCollectionByNameOrId('next_actions'));
      na.set('task', t.id);
      na.set('owner', t.owner); // commitment kept % stays per task owner
      na.set('text', nextAction);
      na.set('due', b.nextActionDate);
      na.set('source', 'review');
      na.set('outcome', 'pending');
      c.app.save(na);
      rec.set('next_action', nextAction);
      rec.set('next_action_date', b.nextActionDate);
      rec.set('next_action_source', 'review');
      entry.nextAction = nextAction;
      entry.nextActionDate = b.nextActionDate;
    }
    if (hasPriority) {
      rec.set('priority', priority);
      entry.priority = { from: t.priority, to: priority };
    }
    if (hasRank) {
      rec.set('rank_override', rank);
      entry.rankOverride = { from: t.rank_override, to: rank };
    }
    if (hasNext || hasPriority || hasRank) {
      c.app.save(rec);
      S.addEvent(c.app, t.id, c.user.id, 'review_entry', 'review', entry, rid);
      S.refreshRanks(c.app, t.owner, c.today, c.settings);
    }
    return { body: S.taskBody(c.app, t.id) };
  });
});

routerAdd('POST', '/api/tt/reviews/{id}/close', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  return S.run(e, (c) => {
    const rv = R.loadReview(c, e.request.pathValue('id'), false);
    if (rv.errors) return rv;
    const review = rv.rec;
    if (c.body.filters !== undefined || c.body.present !== undefined) { // final state of the meeting
      const input = R.parseInput(c.user, c.body);
      if (input.errors) return input;
      review.set('filters', input.filters);
      review.set('present', input.present);
    }
    const summary = R.buildSummary(c.app, review, c.today);
    review.set('closed', c.today);
    review.set('summary', summary);
    c.app.save(review);
    return {
      body: { review: c.app.findRecordById('reviews', review.id), minutes: summary },
      after: () => { R.sendR5($app, summary, c.today); },
    };
  });
});

// Presets: the chair's saved filter sets.
routerAdd('POST', '/api/tt/review-presets', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  return S.run(e, (c) => {
    if (!R.isManager(c.user)) return S.fail(403, 'actor', 'Only Admin and HODs can save presets');
    if (S.blank(c.body.name)) return S.fail(400, 'name', 'Preset name is required');
    const input = R.parseInput(c.user, c.body);
    if (input.errors) return input;
    let rec;
    if (!S.blank(c.body.id)) {
      try { rec = c.app.findRecordById('review_presets', c.body.id); } catch (err) { return S.fail(404, 'id', 'Preset not found'); }
      if (rec.getString('owner') !== c.user.id && c.user.role !== 'admin') return S.fail(403, 'actor', 'Not your preset');
    } else {
      rec = new Record(c.app.findCollectionByNameOrId('review_presets'));
      rec.set('owner', c.user.id);
    }
    rec.set('name', String(c.body.name).trim());
    rec.set('filters', input.filters);
    c.app.save(rec);
    return { body: { preset: c.app.findRecordById('review_presets', rec.id) } };
  });
});

routerAdd('DELETE', '/api/tt/review-presets/{id}', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  return S.run(e, (c) => {
    if (!R.isManager(c.user)) return S.fail(403, 'actor', 'Only Admin and HODs can delete presets');
    let rec;
    try { rec = c.app.findRecordById('review_presets', e.request.pathValue('id')); } catch (err) { return S.fail(404, 'id', 'Preset not found'); }
    if (rec.getString('owner') !== c.user.id && c.user.role !== 'admin') return S.fail(403, 'actor', 'Not your preset');
    c.app.delete(rec);
    return { body: { ok: true } };
  });
});
