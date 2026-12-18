/// <reference path="../pb_data/types.d.ts" />
// Task endpoints. Every write happens in one transaction together with its task_events
// row(s); the task is (re)read inside that transaction before validating. Helpers live in
// lib/taskStore.js; goja handlers do not share outer scope, so each one requires its libs.

// Create (Rules 8.3, 8.9). With `reviewId`, the chair creates it in their open review: the
// source is Review meeting and the `created` event carries the review, so it is in the minutes.
routerAdd('POST', '/api/tt/tasks', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const R = require(__hooks + '/lib/reviewStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  const metrics = require(__hooks + '/lib/metrics.js');
  return S.run(e, (c) => {
    const b = c.body;
    let reviewId = '';
    if (!S.blank(b.reviewId)) {
      const rv = R.loadReview(c, String(b.reviewId), false);
      if (rv.errors) return rv;
      reviewId = rv.rec.id;
      b.source = 'review';
    }
    const input = {
      title: b.title, category: b.category, area: b.area, owner: b.owner, source: b.source,
      priority: b.priority, target: b.target, doneMeans: b.doneMeans,
    };
    if (!S.blank(b.target) && !S.DATE_RE.test(String(b.target))) {
      return S.fail(400, 'target', 'Target date must be YYYY-MM-DD');
    }
    const v = rules.validateNewTask(input, c.today, c.settings);
    const errors = v.errors.slice();
    if (!S.blank(b.priority) && ['P1', 'P2', 'P3'].indexOf(b.priority) < 0) errors.push({ field: 'priority', msg: 'Unknown priority' });
    const sources = ['review', 'breakdown', 'pm_finding', 'audit', 'management', 'self'];
    if (!S.blank(b.source) && sources.indexOf(b.source) < 0) errors.push({ field: 'source', msg: 'Unknown source' });
    const find = (coll, id) => { try { return c.app.findRecordById(coll, id); } catch (err) { return null; } };
    const cat = S.blank(b.category) ? null : find('categories', b.category);
    if (!S.blank(b.category) && (!cat || !cat.getBool('active'))) errors.push({ field: 'category', msg: 'Unknown category' });
    if (!S.blank(b.area) && !find('areas', b.area)) errors.push({ field: 'area', msg: 'Unknown area' });
    const owner = S.blank(b.owner) ? null : find('users', b.owner);
    if (!S.blank(b.owner) && (!owner || !owner.getBool('active'))) errors.push({ field: 'owner', msg: 'Owner must be an active user' });
    const support = [];
    (Array.isArray(b.support) ? b.support : []).forEach((id) => {
      if (id === b.owner || support.indexOf(id) >= 0) return;
      const u = find('users', id);
      if (!u || !u.getBool('active')) errors.push({ field: 'support', msg: 'Support must be active users' });
      else support.push(id);
    });
    if (errors.length) return S.invalid(errors);
    if (cat.getBool('restricted')) {
      if (!c.user.manpower_access && c.user.role !== 'admin') {
        return S.fail(403, 'category', 'You cannot assign tasks in this category');
      }
      // Everyone on a restricted task must be able to see it.
      const noAccess = 'No access to Manpower tasks';
      if (!S.hasRestrictedAccess(owner)) errors.push({ field: 'owner', msg: noAccess });
      support.forEach((id) => {
        if (!S.hasRestrictedAccess(find('users', id))) errors.push({ field: 'support', msg: noAccess });
      });
      if (errors.length) return S.invalid(errors);
    }

    // Load warning counts the owner's open tasks before this one (Rule 8.9).
    const open = S.openTasksOf(c.app, owner.id).map(S.plainTask);
    let loadWarning;
    if (open.length > c.settings.load_warning) {
      loadWarning = {
        open: open.length,
        active: Math.min(open.length, c.settings.active_count),
        overdue: open.filter((t) => metrics.daysOverdue(t, c.today) > 0).length,
      };
    }

    const max = new DynamicModel({ n: 0 });
    c.app.db().newQuery("SELECT COALESCE(MAX(CAST(SUBSTR(code, 3) AS INTEGER)), 0) AS n FROM tasks WHERE code LIKE 'T-%'").one(max);
    const code = 'T-' + String(max.n + 1).padStart(4, '0');

    const rec = new Record(c.app.findCollectionByNameOrId('tasks'));
    rec.set('code', code);
    rec.set('title', String(b.title).trim());
    rec.set('category', b.category);
    rec.set('area', b.area);
    rec.set('tags', Array.isArray(b.tags) ? b.tags.map(String) : []);
    rec.set('owner', owner.id);
    rec.set('owner_department', owner.getString('department'));
    rec.set('support', support);
    rec.set('assigner', c.user.id);
    rec.set('source', b.source);
    rec.set('priority', b.priority);
    rec.set('done_means', String(b.doneMeans).trim());
    rec.set('original_target', b.target);
    rec.set('current_target', b.target);
    rec.set('target_changes', 0);
    rec.set('status', 'open');
    rec.set('status_since', c.today);
    c.app.save(rec);
    if (reviewId) {
      S.addEvent(c.app, rec.id, c.user.id, 'created', 'review', {
        target: b.target, owner: owner.id, priority: b.priority, doneMeans: String(b.doneMeans).trim(),
      }, reviewId);
    } else S.addEvent(c.app, rec.id, c.user.id, 'created', 'assigner', { target: b.target, owner: owner.id });
    S.refreshRanks(c.app, owner.id, c.today, c.settings);
    return { body: S.taskBody(c.app, rec.id, loadWarning ? { loadWarning } : {}) };
  });
});

// Owner or support update (Rules 8.5, 8.6; §3, §6).
routerAdd('POST', '/api/tt/tasks/{id}/update', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    const t = c.t;
    const b = c.body;
    const uid = c.user.id;
    if (!(t.owner && t.owner === uid) && t.support.indexOf(uid) < 0) {
      return S.fail(403, 'actor', 'Only the owner or support can update this task');
    }
    // Updates are for working tasks only; close/send-back/drop have their own endpoints.
    if (!S.isOpen(t.status)) return S.fail(400, 'status', 'This task is ' + t.status + ' and cannot be updated');
    let status;
    if (S.blank(b.status)) {
      status = t.status === 'open' ? 'in_progress' : t.status; // §6: Open → In progress on first update
    } else {
      status = String(b.status);
      if (['in_progress', 'waiting', 'done'].indexOf(status) < 0) {
        return S.fail(400, 'status', 'Status must be In progress, Waiting or Done');
      }
      const tr = rules.canTransition(t, c.user, status);
      if (!tr.ok) return { status: 403, errors: tr.errors };
    }
    if (!S.blank(b.nextActionDate) && !S.DATE_RE.test(String(b.nextActionDate))) {
      return S.fail(400, 'nextActionDate', 'Next action date must be YYYY-MM-DD');
    }
    const naRec = S.pendingNextAction(c.app, t.id);
    const na = naRec ? { outcome: 'pending', due: S.dateOnly(naRec.getString('due')) } : null;
    const attachmentCount = c.app.findRecordsByFilter('attachments', 'task = {:t}', '', 0, 0, { t: t.id }).length;
    const input = {
      latestUpdate: b.latestUpdate, nextAction: b.nextAction, nextActionDate: b.nextActionDate,
      status, waitingOn: b.waitingOn, commitment: b.commitment, attachmentCount,
    };
    const v = rules.validateUpdate(t, na, input, c.today, c.settings);
    if (!v.ok) return S.invalid(v.errors);

    // Rule 8.6: mark the pending next action kept / not kept, or replaced when superseded unmarked.
    let commitment = null;
    if (naRec) {
      const marked = b.commitment === 'kept' || b.commitment === 'not_kept';
      const outcome = marked ? b.commitment : 'replaced';
      naRec.set('outcome', outcome);
      naRec.set('marked_on', c.today);
      c.app.save(naRec);
      if (marked) commitment = { nextActionId: naRec.id, text: naRec.getString('text'), due: na.due, outcome };
    }
    const nextAction = String(b.nextAction).trim();
    // A Done update leaves nothing pending: its next action is shown on the task, but waiting
    // for the assigner's verification must not count as a commitment not kept. Send-back asks
    // for a fresh update, which sets the next commitment.
    if (status !== 'done') {
      const newNa = new Record(c.app.findCollectionByNameOrId('next_actions'));
      newNa.set('task', t.id);
      // Commitment kept % is per task owner (§10), even when support posts the update.
      newNa.set('owner', t.owner || uid);
      newNa.set('text', nextAction);
      newNa.set('due', b.nextActionDate);
      newNa.set('source', 'owner');
      newNa.set('outcome', 'pending');
      c.app.save(newNa);
    }

    const rec = c.task;
    const latestUpdate = String(b.latestUpdate).trim();
    rec.set('latest_update', latestUpdate);
    rec.set('latest_update_at', c.today);
    rec.set('latest_update_source', 'owner');
    rec.set('next_action', nextAction);
    rec.set('next_action_date', b.nextActionDate);
    rec.set('next_action_source', 'owner');
    rec.set('last_updated', c.today);
    rec.set('waiting_on', status === 'waiting' ? String(b.waitingOn).trim() : '');
    if (status !== t.status) {
      rec.set('status', status);
      rec.set('status_since', c.today);
    }
    c.app.save(rec);

    if (commitment) S.addEvent(c.app, t.id, uid, 'commitment', 'owner', commitment);
    S.addEvent(c.app, t.id, uid, 'update', 'owner', {
      latestUpdate, nextAction, nextActionDate: b.nextActionDate,
      from: t.status, status, waitingOn: status === 'waiting' ? String(b.waitingOn).trim() : '',
    });
    S.refreshRanks(c.app, t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, t.id) };
  });
});

// Target change, assigner only (Rules 8.4, 8.15).
routerAdd('POST', '/api/tt/tasks/{id}/target', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    const t = c.t;
    const b = c.body;
    if (c.user.id !== t.assigner) return S.fail(403, 'actor', 'Only the assigner can change the target date');
    if (!S.isOpen(t.status)) return S.fail(400, 'status', 'The target of a ' + t.status + ' task cannot change');
    if (!S.blank(b.newTarget) && !S.DATE_RE.test(String(b.newTarget))) {
      return S.fail(400, 'newTarget', 'New target date must be YYYY-MM-DD');
    }
    const v = rules.validateTargetChange(t, c.user.id, b.newTarget, b.remark, c.today, c.settings);
    if (!v.ok) return S.invalid(v.errors);
    let reviewId = '';
    if (!S.blank(b.reviewId)) {
      let rv = null;
      try { rv = c.app.findRecordById('reviews', b.reviewId); } catch (err) {
        return S.fail(400, 'reviewId', 'Unknown review');
      }
      if (rv.getString('chair') !== c.user.id) return S.fail(403, 'reviewId', 'Not your review');
      if (rv.getString('closed')) return S.fail(400, 'reviewId', 'This review is closed');
      reviewId = rv.id;
    }
    const rec = c.task;
    rec.set('current_target', b.newTarget);
    rec.set('target_changes', v.changeNo);
    c.app.save(rec);
    S.addEvent(c.app, t.id, c.user.id, 'target_change', reviewId ? 'review' : 'assigner', {
      old: t.current_target, new: b.newTarget, pushDays: v.pushDays, changeNo: v.changeNo,
      remark: String(b.remark).trim(),
    }, reviewId);
    S.refreshRanks(c.app, t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, t.id) };
  });
});

// Assigner remark (Rule 8.15).
routerAdd('POST', '/api/tt/tasks/{id}/remark', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.runOnTask(e, (c) => {
    if (c.user.id !== c.t.assigner) return S.fail(403, 'actor', 'Only the assigner can add a remark');
    if (S.blank(c.body.remark)) return S.fail(400, 'remark', 'Remark is required');
    S.addEvent(c.app, c.t.id, c.user.id, 'assigner_remark', 'assigner', { remark: String(c.body.remark).trim() });
    return { body: S.taskBody(c.app, c.t.id) };
  });
});

// Done -> Closed, assigner or admin (§6).
routerAdd('POST', '/api/tt/tasks/{id}/close', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    const tr = rules.canTransition(c.t, c.user, 'closed');
    if (!tr.ok) return { status: 403, errors: tr.errors };
    const rec = c.task;
    rec.set('status', 'closed');
    rec.set('status_since', c.today);
    rec.set('verified_by', c.user.id);
    rec.set('closed_at', c.today);
    c.app.save(rec);
    S.retirePendingNextActions(c.app, c.t.id, c.today);
    S.addEvent(c.app, c.t.id, c.user.id, 'status', 'assigner', {
      from: c.t.status, to: 'closed', remark: S.blank(c.body.remark) ? '' : String(c.body.remark).trim(),
    });
    S.refreshRanks(c.app, c.t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, c.t.id) };
  });
});

// Done -> In progress (not accepted), assigner or admin (§6).
routerAdd('POST', '/api/tt/tasks/{id}/send-back', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    if (c.user.id !== c.t.assigner && c.user.role !== 'admin') {
      return S.fail(403, 'actor', 'Only the assigner or Admin can send a task back');
    }
    if (c.t.status !== 'done') return S.fail(403, 'status', 'Only a done task can be sent back');
    const tr = rules.canTransition(c.t, c.user, 'in_progress');
    if (!tr.ok) return { status: 403, errors: tr.errors };
    const rec = c.task;
    rec.set('status', 'in_progress');
    rec.set('status_since', c.today);
    // Nothing is pending after a Done update: the owner's update is due now.
    rec.set('next_action_date', c.today);
    c.app.save(rec);
    S.addEvent(c.app, c.t.id, c.user.id, 'status', 'assigner', {
      from: 'done', to: 'in_progress', remark: S.blank(c.body.remark) ? '' : String(c.body.remark).trim(),
    });
    S.refreshRanks(c.app, c.t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, c.t.id) };
  });
});

// Drop with a reason, assigner or admin (§6, Rule 8.13).
routerAdd('POST', '/api/tt/tasks/{id}/drop', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    const tr = rules.canTransition(c.t, c.user, 'dropped');
    if (!tr.ok) return { status: 403, errors: tr.errors };
    if (S.blank(c.body.reason)) return S.fail(400, 'reason', 'Reason is required');
    const reason = String(c.body.reason).trim();
    const rec = c.task;
    rec.set('status', 'dropped');
    rec.set('status_since', c.today);
    rec.set('drop_reason', reason);
    c.app.save(rec);
    S.retirePendingNextActions(c.app, c.t.id, c.today);
    S.addEvent(c.app, c.t.id, c.user.id, 'status', 'assigner', { from: c.t.status, to: 'dropped', reason });
    S.refreshRanks(c.app, c.t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, c.t.id) };
  });
});

// Closed -> In progress with a reason, assigner or admin (spec §3). Dropped stays dropped.
routerAdd('POST', '/api/tt/tasks/{id}/reopen', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const rules = require(__hooks + '/lib/rules.js');
  return S.runOnTask(e, (c) => {
    if (c.user.id !== c.t.assigner && c.user.role !== 'admin') {
      return S.fail(403, 'actor', 'Only the assigner or Admin can reopen a task');
    }
    const tr = rules.canTransition(c.t, c.user, 'in_progress');
    if (c.t.status !== 'closed' || !tr.ok) return S.fail(403, 'status', 'Only a closed task can be reopened');
    if (S.blank(c.body.reason)) return S.fail(400, 'reason', 'Reason is required');
    const reason = String(c.body.reason).trim();
    const rec = c.task;
    rec.set('status', 'in_progress');
    rec.set('status_since', c.today);
    rec.set('verified_by', '');
    rec.set('closed_at', '');
    rec.set('next_action_date', c.today); // the owner's update is due now
    c.app.save(rec);
    S.addEvent(c.app, c.t.id, c.user.id, 'status', 'assigner', { from: 'closed', to: 'in_progress', reason });
    S.refreshRanks(c.app, c.t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, c.t.id) };
  });
});

// Edit title, done means, priority, support, tags: assigner or admin (spec §3; Rule 8.7 bars
// the owner). Validated as on create; logs an `edit` event with old -> new values.
routerAdd('POST', '/api/tt/tasks/{id}/edit', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.runOnTask(e, (c) => {
    const t = c.t;
    const b = c.body;
    const rec = c.task;
    if (c.user.id !== t.assigner && c.user.role !== 'admin') return S.fail(403, 'actor', 'Only the assigner or Admin can edit this task');
    if (t.status === 'closed' || t.status === 'dropped') return S.fail(400, 'status', 'A ' + t.status + ' task cannot be edited');
    const errors = [];
    const changes = {};
    const has = (k) => b[k] !== undefined && b[k] !== null;
    const text = (k, field, label) => {
      if (!has(k)) return;
      const v = String(b[k]).trim();
      if (!v) { errors.push({ field: k, msg: label + ' is required' }); return; }
      if (v !== rec.getString(field)) changes[k] = { from: rec.getString(field), to: v };
    };
    text('title', 'title', 'Title');
    text('doneMeans', 'done_means', 'What does done mean');
    if (has('priority')) {
      if (['P1', 'P2', 'P3'].indexOf(b.priority) < 0) errors.push({ field: 'priority', msg: 'Unknown priority' });
      else if (b.priority !== t.priority) changes.priority = { from: t.priority, to: b.priority };
    }
    if (has('support')) {
      if (!Array.isArray(b.support)) errors.push({ field: 'support', msg: 'Support must be a list of users' });
      else {
        const restricted = c.app.findRecordById('categories', rec.getString('category')).getBool('restricted');
        const support = [];
        b.support.forEach((id) => {
          id = String(id);
          if (id === t.owner || support.indexOf(id) >= 0) return;
          let u = null;
          try { u = c.app.findRecordById('users', id); } catch (err) { u = null; }
          // People already on the task may stay even if they have since left.
          if (t.support.indexOf(id) < 0 && (!u || !u.getBool('active'))) errors.push({ field: 'support', msg: 'Support must be active users' });
          else if (restricted && (!u || !S.hasRestrictedAccess(u))) errors.push({ field: 'support', msg: 'No access to Manpower tasks' });
          else support.push(id);
        });
        const same = support.length === t.support.length && support.every((id) => t.support.indexOf(id) >= 0);
        if (!same) changes.support = { from: t.support, to: support };
      }
    }
    if (has('tags')) {
      if (!Array.isArray(b.tags)) errors.push({ field: 'tags', msg: 'Tags must be a list' });
      else {
        const old = S.json(rec, 'tags') || [];
        const tags = [];
        b.tags.map((x) => String(x).trim()).forEach((x) => { if (x && tags.indexOf(x) < 0) tags.push(x); });
        if (JSON.stringify(tags) !== JSON.stringify(old)) changes.tags = { from: old, to: tags };
      }
    }
    if (errors.length) return S.invalid(errors);
    if (!Object.keys(changes).length) return S.fail(400, 'edit', 'Nothing to change');
    const fields = { title: 'title', doneMeans: 'done_means', priority: 'priority', support: 'support', tags: 'tags' };
    Object.keys(changes).forEach((k) => rec.set(fields[k], changes[k].to));
    c.app.save(rec);
    S.addEvent(c.app, t.id, c.user.id, 'edit', 'assigner', { changes });
    if (changes.priority) S.refreshRanks(c.app, t.owner, c.today, c.settings);
    return { body: S.taskBody(c.app, t.id) };
  });
});

// New owner, assigner or admin (Rules 8.1, 8.12).
routerAdd('POST', '/api/tt/tasks/{id}/reassign', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.runOnTask(e, (c) => {
    const t = c.t;
    const b = c.body;
    if (c.user.id !== t.assigner && c.user.role !== 'admin') {
      return S.fail(403, 'actor', 'Only the assigner or Admin can reassign');
    }
    if (!S.isOpen(t.status)) return S.fail(400, 'status', 'A ' + t.status + ' task cannot be reassigned');
    const errors = [];
    let owner = null;
    if (S.blank(b.ownerId)) errors.push({ field: 'ownerId', msg: 'New owner is required' });
    else {
      try { owner = c.app.findRecordById('users', b.ownerId); } catch (err) { owner = null; }
      if (!owner || !owner.getBool('active')) errors.push({ field: 'ownerId', msg: 'Owner must be an active user' });
      else if (owner.id === t.owner) errors.push({ field: 'ownerId', msg: 'Already the owner' });
      else if (c.app.findRecordById('categories', c.task.getString('category')).getBool('restricted') &&
        !S.hasRestrictedAccess(owner)) errors.push({ field: 'ownerId', msg: 'No access to Manpower tasks' });
    }
    if (S.blank(b.reason)) errors.push({ field: 'reason', msg: 'Reason is required' });
    if (errors.length) return S.invalid(errors);
    const reason = String(b.reason).trim();
    const rec = c.task;
    rec.set('owner', owner.id);
    rec.set('owner_department', owner.getString('department'));
    rec.set('support', t.support.filter((id) => id !== owner.id));
    rec.set('rank_override', 0);
    c.app.save(rec);
    S.settlePendingOnReassign(c.app, t.id, c.user.id, c.today); // the new owner sets their own
    S.addEvent(c.app, t.id, c.user.id, 'reassign', 'assigner', { from: t.owner, to: owner.id, reason });
    S.refreshRanks(c.app, t.owner, c.today, c.settings);
    S.refreshRanks(c.app, owner.id, c.today, c.settings);
    return { body: S.taskBody(c.app, t.id) };
  });
});

// One-off reminder to the owner, assigner only. Mail goes only when SMTP is enabled.
routerAdd('POST', '/api/tt/tasks/{id}/remind', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.runOnTask(e, (c) => {
    const t = c.t;
    if (c.user.id !== t.assigner) return S.fail(403, 'actor', 'Only the assigner can send a reminder');
    if (!S.isOpen(t.status)) return S.fail(400, 'status', 'Reminders are only for open tasks');
    if (!t.owner) return S.fail(400, 'owner', 'This task has no owner');
    const owner = c.app.findRecordById('users', t.owner);
    const assigner = c.app.findRecordById('users', c.user.id);
    S.addEvent(c.app, t.id, c.user.id, 'reminder_sent', 'assigner', { to: t.owner });
    const code = c.task.getString('code');
    const title = c.task.getString('title');
    return {
      body: S.taskBody(c.app, t.id),
      after: () => {
        const settings = $app.settings();
        if (!settings.smtp.enabled) return;
        $app.newMailClient().send(new MailerMessage({
          from: { address: settings.meta.senderAddress, name: settings.meta.senderName },
          to: [{ address: owner.email() }],
          subject: 'Reminder: ' + code + ' ' + title,
          text: assigner.getString('name') + ' asks for an update on ' + code + ' "' + title + '".\n' +
            'Please open the task tracker and post your update.\n',
        }));
      },
    };
  });
});

// History: events and next actions, newest first, with the tasks view rule.
routerAdd('GET', '/api/tt/tasks/{id}/history', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.runOnTask(e, (c) => ({
    body: {
      events: c.app.findRecordsByFilter('task_events', 'task = {:t}', '-created', 0, 0, { t: c.t.id }),
      nextActions: c.app.findRecordsByFilter('next_actions', 'task = {:t}', '-created', 0, 0, { t: c.t.id }),
    },
  }));
});

// Owner workload (Rule 8.9): counts only, so any signed-in user can check before assigning
// without seeing tasks they cannot access.
routerAdd('GET', '/api/tt/users/{id}/load', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const sorting = require(__hooks + '/lib/sorting.js');
  const metrics = require(__hooks + '/lib/metrics.js');
  return S.run(e, (c) => {
    let owner;
    try { owner = c.app.findRecordById('users', e.request.pathValue('id')); } catch (err) { owner = null; }
    if (!owner) return S.fail(404, 'id', 'User not found');
    const open = S.openTasksOf(c.app, owner.id).map(S.plainTask);
    const ranks = sorting.rankOwnerTasks(open, c.today, c.settings);
    return {
      body: {
        open: open.length,
        active: ranks.filter((r) => r.active).length,
        overdue: open.filter((t) => metrics.daysOverdue(t, c.today) > 0).length,
        threshold: c.settings.load_warning,
      },
    };
  });
});
