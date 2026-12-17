import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const r = require('../../server/pb_hooks/lib/rules.js');

const T = '2026-12-16';
const S = { windows: { P1: 2, P2: 5, P3: 9 }, escalate_multiplier: 2, max_days: 14, active_count: 5, load_warning: 10, commitment_target: 80 };
const has = (res, field) => res.errors.some((e) => e.field === field);
const msg = (res, field) => (res.errors.find((e) => e.field === field) || {}).msg;

const newInput = (o) => Object.assign({
  title: 'Fix seal', category: 'Maintenance', area: 'A1', owner: 'u1', support: [], source: 'Meeting',
  priority: 'P2', target: '2026-12-20', doneMeans: 'Seal replaced', tags: [],
}, o || {});

describe('validateNewTask', () => {
  it('accepts valid input', () => expect(r.validateNewTask(newInput(), T, S).ok).toBe(true));
  it('target +14 ok', () => expect(r.validateNewTask(newInput({ target: '2026-12-30' }), T, S).ok).toBe(true));
  it('target +15 rejected', () => {
    const res = r.validateNewTask(newInput({ target: '2026-12-31' }), T, S);
    expect(res.ok).toBe(false);
    expect(msg(res, 'target')).toBe('Max 14 days: by 30-Dec-2026');
  });
  it('target before today rejected', () => expect(has(r.validateNewTask(newInput({ target: '2026-12-15' }), T, S), 'target')).toBe(true));
  it('missing doneMeans rejected', () => expect(has(r.validateNewTask(newInput({ doneMeans: ' ' }), T, S), 'doneMeans')).toBe(true));
});

describe('isVague', () => {
  it('in progress', () => expect(r.isVague('in progress')).toBe(true));
  it('Pending.', () => expect(r.isVague('Pending.')).toBe(true));
  it('Will check tomorrow', () => expect(r.isVague('Will check tomorrow')).toBe(true));
  it('specific text', () => expect(r.isVague('Seal collected; scoring on rod')).toBe(false));
  it('ok done', () => expect(r.isVague('ok done')).toBe(true));
  it('long text padded with filler', () => expect(r.isVague('work in progress pending ongoing')).toBe(true));
});

describe('nextActionCap', () => {
  it('P1 capped by window', () => expect(r.nextActionCap({ priority: 'P1', current_target: '2026-12-30' }, T, S)).toBe('2026-12-18'));
  it('P2 capped by target', () => expect(r.nextActionCap({ priority: 'P2', current_target: '2026-12-17' }, T, S)).toBe('2026-12-17'));
  it('target passed uses window from today', () => expect(r.nextActionCap({ priority: 'P2', current_target: '2026-12-10' }, T, S)).toBe('2026-12-21'));
});

describe('needsCommitmentMark', () => {
  const t = { status: 'open' };
  it('due in past pending', () => expect(r.needsCommitmentMark(t, { text: 'x', due: '2026-12-15', outcome: 'pending' }, T)).toBe(true));
  it('due today pending', () => expect(r.needsCommitmentMark(t, { text: 'x', due: T, outcome: 'pending' }, T)).toBe(true));
  it('due future', () => expect(r.needsCommitmentMark(t, { text: 'x', due: '2026-12-17', outcome: 'pending' }, T)).toBe(false));
  it('none', () => expect(r.needsCommitmentMark(t, null, T)).toBe(false));
});

describe('validateUpdate', () => {
  const task = { priority: 'P2', current_target: '2026-12-30', status: 'in_progress' };
  const inp = (o) => Object.assign({ commitment: null, latestUpdate: 'Seal collected; scoring on rod', nextAction: 'Machine the rod surface', nextActionDate: '2026-12-18', status: 'in_progress', waitingOn: '', attachmentCount: 0 }, o || {});
  it('valid', () => expect(r.validateUpdate(task, null, inp(), T, S).ok).toBe(true));
  it('date beyond cap', () => expect(has(r.validateUpdate(task, null, inp({ nextActionDate: '2026-12-22' }), T, S), 'nextActionDate')).toBe(true));
  it('date before today', () => expect(has(r.validateUpdate(task, null, inp({ nextActionDate: '2026-12-15' }), T, S), 'nextActionDate')).toBe(true));
  it('commitment required', () => {
    const na = { text: 'Call vendor', due: '2026-12-15', outcome: 'pending' };
    expect(has(r.validateUpdate(task, na, inp(), T, S), 'commitment')).toBe(true);
    expect(r.validateUpdate(task, na, inp({ commitment: 'kept' }), T, S).ok).toBe(true);
  });
  it('commitment accepted when not required', () => expect(r.validateUpdate(task, null, inp({ commitment: 'kept' }), T, S).ok).toBe(true));
  it('waiting needs waitingOn', () => expect(has(r.validateUpdate(task, null, inp({ status: 'waiting' }), T, S), 'waitingOn')).toBe(true));
  it('done needs evidence', () => expect(has(r.validateUpdate(task, null, inp({ status: 'done', attachmentCount: 0 }), T, S), 'evidence')).toBe(true));
  it('done still requires next action and date', () => {
    const res = r.validateUpdate(task, null, inp({ status: 'done', attachmentCount: 1, nextAction: '', nextActionDate: '' }), T, S);
    expect(has(res, 'nextAction')).toBe(true);
    expect(has(res, 'nextActionDate')).toBe(true);
  });
  it('done passes with next action, date and evidence', () => expect(r.validateUpdate(task, null, inp({ status: 'done', attachmentCount: 1 }), T, S).ok).toBe(true));
  it('vague latestUpdate', () => {
    const res = r.validateUpdate(task, null, inp({ latestUpdate: 'in progress' }), T, S);
    expect(msg(res, 'latestUpdate')).toBe('Updates like “in progress”, “pending” or “will check” are not accepted. Say what was done.');
  });
  it('vague nextAction', () => expect(has(r.validateUpdate(task, null, inp({ nextAction: 'will check' }), T, S), 'nextAction')).toBe(true));
});

describe('targetChangeCap', () => {
  it('future target', () => expect(r.targetChangeCap({ current_target: '2026-12-30' }, T, S)).toBe('2027-01-13'));
  it('past target', () => expect(r.targetChangeCap({ current_target: '2026-12-10' }, T, S)).toBe('2026-12-30'));
});

describe('validateTargetChange', () => {
  const task = { assigner: 'a1', current_target: '2026-12-23', target_changes: 1 };
  it('non-assigner refused', () => {
    const res = r.validateTargetChange(task, 'admin1', '2026-12-30', 'vendor delay', T, S);
    expect(res.ok).toBe(false);
    expect(msg(res, 'actor')).toBe('Only the assigner can change the target date');
  });
  it('empty remark', () => expect(has(r.validateTargetChange(task, 'a1', '2026-12-30', '  ', T, S), 'remark')).toBe(true));
  it('before today', () => expect(has(r.validateTargetChange(task, 'a1', '2026-12-15', 'x', T, S), 'newTarget')).toBe(true));
  it('beyond cap', () => expect(has(r.validateTargetChange(task, 'a1', '2027-01-07', 'x', T, S), 'newTarget')).toBe(true));
  it('same as current', () => expect(has(r.validateTargetChange(task, 'a1', '2026-12-23', 'x', T, S), 'newTarget')).toBe(true));
  it('ok', () => {
    const res = r.validateTargetChange(task, 'a1', '2026-12-30', 'vendor delay', T, S);
    expect(res.ok).toBe(true);
    expect(res.pushDays).toBe(7);
    expect(res.changeNo).toBe(2);
  });
  it('earlier gives negative push', () => expect(r.validateTargetChange(task, 'a1', '2026-12-20', 'x', T, S).pushDays).toBe(-3));
});

describe('canTransition', () => {
  const task = (o) => Object.assign({ status: 'open', owner: 'o1', assigner: 'a1', support: ['s1'] }, o || {});
  const owner = { id: 'o1', role: 'user' };
  const assigner = { id: 'a1', role: 'hod' };
  const admin = { id: 'x', role: 'admin' };
  it('owner open->in_progress', () => expect(r.canTransition(task(), owner, 'in_progress').ok).toBe(true));
  it('owner ->done', () => expect(r.canTransition(task({ status: 'in_progress' }), owner, 'done').ok).toBe(true));
  it('support cannot done', () => expect(r.canTransition(task(), { id: 's1', role: 'user' }, 'done').ok).toBe(false));
  it('support waiting', () => expect(r.canTransition(task(), { id: 's1', role: 'user' }, 'waiting').ok).toBe(true));
  it('assigner done->closed', () => expect(r.canTransition(task({ status: 'done' }), assigner, 'closed').ok).toBe(true));
  it('owner done->closed refused', () => expect(r.canTransition(task({ status: 'done' }), owner, 'closed').ok).toBe(false));
  it('admin done->in_progress', () => expect(r.canTransition(task({ status: 'done' }), admin, 'in_progress').ok).toBe(true));
  it('owner dropped refused', () => expect(r.canTransition(task(), owner, 'dropped').ok).toBe(false));
  it('assigner dropped', () => expect(r.canTransition(task(), assigner, 'dropped').ok).toBe(true));
  it('closed reopens to in_progress for the assigner or admin only; dropped is terminal', () => {
    expect(r.canTransition(task({ status: 'closed' }), admin, 'in_progress').ok).toBe(true);
    expect(r.canTransition(task({ status: 'closed' }), assigner, 'in_progress').ok).toBe(true);
    expect(r.canTransition(task({ status: 'closed' }), owner, 'in_progress').ok).toBe(false);
    expect(r.canTransition(task({ status: 'closed' }), admin, 'dropped').ok).toBe(false);
    expect(r.canTransition(task({ status: 'closed' }), admin, 'open').ok).toBe(false);
    expect(r.canTransition(task({ status: 'dropped' }), assigner, 'open').ok).toBe(false);
    expect(r.canTransition(task({ status: 'dropped' }), admin, 'in_progress').ok).toBe(false);
  });
  it('same status in_progress ok for owner', () => expect(r.canTransition(task({ status: 'in_progress' }), owner, 'in_progress').ok).toBe(true));
  it('same status done is error', () => expect(r.canTransition(task({ status: 'done' }), owner, 'done').ok).toBe(false));
  it('stranger refused', () => expect(r.canTransition(task(), { id: 'z', role: 'user' }, 'in_progress').ok).toBe(false));
});

describe('isTargetPassed', () => {
  it('open and past', () => expect(r.isTargetPassed({ status: 'open', current_target: '2026-12-15' }, T)).toBe(true));
  it('on target day', () => expect(r.isTargetPassed({ status: 'open', current_target: T }, T)).toBe(false));
  it('done', () => expect(r.isTargetPassed({ status: 'done', current_target: '2026-12-01' }, T)).toBe(false));
});
