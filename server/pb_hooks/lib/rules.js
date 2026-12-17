// Shared business rules (ES2015 CommonJS; runs in goja and Node). Never reads the clock.
var dates = require('./dates.js');

var VAGUE_MSG = 'Updates like “in progress”, “pending” or “will check” are not accepted. Say what was done.';
var VAGUE_PHRASES = ['in progress', 'pending', 'will check', 'under process', 'wip', 'ongoing', 'done'];
var OPEN_STATES = ['open', 'in_progress', 'waiting'];

function result(errors) { return { ok: errors.length === 0, errors: errors }; }
function blank(v) { return v === undefined || v === null || String(v).trim() === ''; }
function minDate(a, b) { return a <= b ? a : b; }

function isVague(text) {
  var s = String(text === undefined || text === null ? '' : text).trim();
  if (s.length < 15) return true;
  s = s.toLowerCase();
  for (var i = 0; i < VAGUE_PHRASES.length; i++) {
    var p = VAGUE_PHRASES[i].replace(/ /g, '\\s+');
    s = s.replace(new RegExp('(^|[^a-z0-9])' + p + '(?=[^a-z0-9]|$)', 'g'), '$1 ');
  }
  s = s.replace(/[^a-z0-9\s]/g, ' ');
  var words = s.split(/\s+/).filter(function (w) { return w.length > 0; });
  return words.length < 3;
}

function validateNewTask(input, today, settings) {
  var errors = [];
  var req = [['title', 'Title'], ['category', 'Category'], ['area', 'Area'], ['owner', 'Owner'],
    ['source', 'Source'], ['priority', 'Priority'], ['target', 'Target date'], ['doneMeans', 'What does done mean']];
  req.forEach(function (f) {
    if (blank(input[f[0]])) errors.push({ field: f[0], msg: f[1] + ' is required' });
  });
  if (!blank(input.target)) {
    var cap = dates.addDays(today, settings.max_days);
    if (input.target < today) errors.push({ field: 'target', msg: 'Target cannot be before today' });
    else if (input.target > cap) errors.push({ field: 'target', msg: 'Max ' + settings.max_days + ' days: by ' + dates.fmt(cap) });
  }
  return result(errors);
}

function isTargetPassed(task, today) {
  return OPEN_STATES.indexOf(task.status) >= 0 && today > task.current_target;
}

function nextActionCap(task, today, settings) {
  var windowEnd = dates.addDays(today, settings.windows[task.priority]);
  if (today > task.current_target) return windowEnd;
  return minDate(windowEnd, task.current_target);
}

function needsCommitmentMark(task, openNextAction, today) {
  return !!openNextAction && openNextAction.outcome === 'pending' && openNextAction.due <= today;
}

function validateUpdate(task, openNextAction, input, today, settings) {
  var errors = [];
  var status = blank(input.status) ? task.status : input.status;

  if (needsCommitmentMark(task, openNextAction, today) && input.commitment !== 'kept' && input.commitment !== 'not_kept') {
    errors.push({ field: 'commitment', msg: 'Mark whether the previous next action was kept' });
  }
  if (blank(input.latestUpdate)) errors.push({ field: 'latestUpdate', msg: 'Latest update is required' });
  else if (isVague(input.latestUpdate)) errors.push({ field: 'latestUpdate', msg: VAGUE_MSG });

  if (blank(input.nextAction)) errors.push({ field: 'nextAction', msg: 'Next action is required' });
  else if (isVague(input.nextAction)) errors.push({ field: 'nextAction', msg: VAGUE_MSG });
  if (blank(input.nextActionDate)) errors.push({ field: 'nextActionDate', msg: 'Next action date is required' });
  else {
    var cap = nextActionCap(task, today, settings);
    if (input.nextActionDate < today) errors.push({ field: 'nextActionDate', msg: 'Next action date cannot be before today' });
    else if (input.nextActionDate > cap) errors.push({ field: 'nextActionDate', msg: 'Next action date must be on or before ' + dates.fmt(cap) });
  }
  if (status === 'waiting' && blank(input.waitingOn)) errors.push({ field: 'waitingOn', msg: 'Say who or what you are waiting on' });
  if (status === 'done' && !(input.attachmentCount > 0)) errors.push({ field: 'evidence', msg: 'Attach evidence before marking done' });
  return result(errors);
}

function targetChangeCap(task, today, settings) {
  return dates.addDays(dates.maxDate(task.current_target, today), settings.max_days);
}

function validateTargetChange(task, actorId, newTarget, remark, today, settings) {
  var errors = [];
  if (actorId !== task.assigner) {
    errors.push({ field: 'actor', msg: 'Only the assigner can change the target date' });
    return { ok: false, errors: errors, pushDays: 0, changeNo: 0 };
  }
  if (blank(remark)) errors.push({ field: 'remark', msg: 'Remark is required' });
  var pushDays = 0;
  if (blank(newTarget)) errors.push({ field: 'newTarget', msg: 'New target date is required' });
  else {
    var cap = targetChangeCap(task, today, settings);
    if (newTarget < today) errors.push({ field: 'newTarget', msg: 'New target cannot be before today' });
    else if (newTarget > cap) errors.push({ field: 'newTarget', msg: 'Max ' + settings.max_days + ' days: by ' + dates.fmt(cap) });
    else if (newTarget === task.current_target) errors.push({ field: 'newTarget', msg: 'New target must differ from the current target' });
    pushDays = dates.diffDays(newTarget, task.current_target);
  }
  return { ok: errors.length === 0, errors: errors, pushDays: pushDays, changeNo: (task.target_changes || 0) + 1 };
}

function canTransition(task, actor, to) {
  var from = task.status;
  var no = function (msg) { return { ok: false, errors: [{ field: 'status', msg: msg }] }; };
  var yes = { ok: true, errors: [] };
  var isOwner = !!task.owner && actor.id === task.owner;
  var isSupport = (task.support || []).indexOf(actor.id) >= 0;
  var isAssigner = actor.id === task.assigner || actor.role === 'admin';
  // Reopen (spec 3: admin closes / reopens any task; the assigner verified it). Dropped is final.
  if (from === 'closed' && to === 'in_progress' && isAssigner) return yes;
  if (from === 'closed' || from === 'dropped') return no('This task is ' + from + ' and cannot change');
  var working = OPEN_STATES.indexOf(from) >= 0;

  if (to === from) {
    if ((to === 'in_progress' || to === 'waiting') && (isOwner || isSupport)) return yes;
    return no('Status is already ' + to);
  }
  if (working && isOwner && (to === 'in_progress' || to === 'waiting' || to === 'done')) return yes;
  if (working && isSupport && (to === 'in_progress' || to === 'waiting')) return yes;
  if (isAssigner) {
    if (from === 'done' && (to === 'closed' || to === 'in_progress')) return yes;
    if ((working || from === 'done') && to === 'dropped') return yes;
  }
  return no('You cannot move this task from ' + from + ' to ' + to);
}

module.exports = {
  validateNewTask: validateNewTask,
  isVague: isVague,
  nextActionCap: nextActionCap,
  needsCommitmentMark: needsCommitmentMark,
  validateUpdate: validateUpdate,
  targetChangeCap: targetChangeCap,
  validateTargetChange: validateTargetChange,
  canTransition: canTransition,
  isTargetPassed: isTargetPassed
};
