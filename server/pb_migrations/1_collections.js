/// <reference path="../pb_data/types.d.ts" />
// Collections + access rules. Writes to tasks/task_events/next_actions/attachments
// are superuser-only (rule null); all writes go through custom endpoints.

const AUTH = '@request.auth.id != "" && @request.auth.active = true';
const ADMIN = AUTH + ' && @request.auth.role = "admin"';

// Task visibility rule; `p` is the path prefix to the task ("" on tasks itself).
function taskRule(p) {
  return (
    AUTH + ' && (' +
    '(' + p + 'category.restricted = false || @request.auth.manpower_access = true || @request.auth.role = "admin") && (' +
    '@request.auth.role = "admin" || ' +
    p + 'owner = @request.auth.id || ' +
    p + 'assigner = @request.auth.id || ' +
    p + 'support.id ?= @request.auth.id || ' +
    '(@request.auth.role = "hod" && ' + p + 'owner_department = @request.auth.department) || ' +
    '(@request.auth.department.shared_visibility = true && ' + p + 'owner_department.shared_visibility = true)))'
  );
}

migrate((app) => {
  const text = (name, required) => new TextField({ name, required: !!required });
  const num = (name) => new NumberField({ name });
  const bool = (name) => new BoolField({ name });
  const date = (name, required) => new DateField({ name, required: !!required });
  const json = (name) => new JSONField({ name, maxSize: 1000000 });
  const select = (name, values, required) =>
    new SelectField({ name, values, maxSelect: 1, required: !!required });
  const rel = (name, coll, required, multi) =>
    new RelationField({
      name, collectionId: app.findCollectionByNameOrId(coll).id,
      maxSelect: multi ? 99 : 1, required: !!required, cascadeDelete: false,
    });
  const make = (name, fields, rules, indexes) => {
    const c = new Collection({ type: 'base', name });
    fields.forEach((f) => c.fields.add(f));
    if (indexes) c.indexes = indexes;
    app.save(c); // rules referencing own fields can only be validated once the collection exists
    c.listRule = rules.list === undefined ? null : rules.list;
    c.viewRule = rules.view === undefined ? null : rules.view;
    c.createRule = null;
    c.updateRule = rules.update === undefined ? null : rules.update;
    c.deleteRule = null;
    app.save(c);
    return c;
  };

  const readAll = { list: AUTH, view: AUTH };

  make('departments', [text('name', true), bool('shared_visibility')],
    { list: AUTH, view: AUTH, update: ADMIN });

  // users: extend the built-in auth collection
  const users = app.findCollectionByNameOrId('users');
  const nameField = users.fields.getByName('name');
  if (nameField) nameField.required = true;
  else users.fields.add(text('name', true));
  users.fields.add(text('username', true));
  users.fields.add(text('emp_code', true));
  users.fields.add(rel('department', 'departments', true));
  users.fields.add(select('role', ['user', 'hod', 'admin'], true));
  users.fields.add(bool('manpower_access'));
  users.fields.add(bool('active'));
  users.fields.add(bool('must_change_password'));
  users.fields.add(date('temp_password_expires'));
  users.fields.add(num('failed_logins'));
  users.fields.add(bool('locked'));
  users.fields.add(bool('details_confirmed'));
  users.fields.add(bool('welcome_seen'));
  users.addIndex('idx_users_username', true, 'username', '');
  users.addIndex('idx_users_emp_code', true, 'emp_code', '');
  users.passwordAuth.identityFields = ['username', 'email'];
  users.authToken.duration = 2592000;
  users.listRule = AUTH;
  users.viewRule = AUTH;
  users.createRule = null;
  users.updateRule = null;
  users.deleteRule = null;
  app.save(users);

  make('categories', [
    text('name', true), select('kind', ['type', 'project']),
    bool('restricted'), bool('active'), num('sort'),
  ], readAll);
  make('areas', [text('name', true), num('sort')], readAll);

  make('reviews', [
    rel('chair', 'users', true), text('preset_name'), json('filters'), json('present'),
    date('started', true), date('closed'), json('summary'),
  ], {});
  make('review_presets', [text('name', true), rel('owner', 'users'), json('filters')],
    { list: AUTH, view: AUTH, update: ADMIN });

  const tasks = make('tasks', [
    text('code', true), text('title', true),
    rel('category', 'categories', true), rel('area', 'areas', true), json('tags'),
    rel('owner', 'users'), rel('owner_department', 'departments'),
    rel('support', 'users', false, true), rel('assigner', 'users', true),
    select('source', ['review', 'breakdown', 'pm_finding', 'audit', 'management', 'self'], true),
    select('priority', ['P1', 'P2', 'P3'], true),
    text('done_means', true),
    date('original_target', true), date('current_target', true), num('target_changes'),
    select('status', ['open', 'in_progress', 'waiting', 'done', 'closed', 'dropped'], true),
    date('status_since'), text('waiting_on'),
    text('latest_update'), date('latest_update_at'), select('latest_update_source', ['owner', 'review']),
    text('next_action'), date('next_action_date'), select('next_action_source', ['owner', 'review']),
    date('last_updated'), num('rank'), num('rank_override'),
    rel('verified_by', 'users'), date('closed_at'), text('drop_reason'),
  ], { list: taskRule(''), view: taskRule('') },
  ['CREATE UNIQUE INDEX idx_tasks_code ON tasks (code)']);

  make('task_events', [
    rel('task', 'tasks', true), rel('actor', 'users'),
    new AutodateField({ name: 'created', onCreate: true, onUpdate: false }),
    select('type', ['created', 'update', 'commitment', 'target_change', 'status', 'reassign',
      'review_remark', 'assigner_remark', 'reminder_sent'], true),
    select('source', ['owner', 'assigner', 'review', 'system'], true),
    rel('review', 'reviews'), json('data'),
  ], { list: taskRule('task.'), view: taskRule('task.') });

  make('next_actions', [
    rel('task', 'tasks', true), rel('owner', 'users', true), text('text', true),
    date('due', true), select('source', ['owner', 'review']),
    select('outcome', ['pending', 'kept', 'not_kept']), date('marked_on'),
  ], { list: taskRule('task.'), view: taskRule('task.') });

  make('attachments', [
    rel('task', 'tasks', true),
    new FileField({
      name: 'file', required: true, protected: true, maxSelect: 1, maxSize: 5242880,
      mimeTypes: [
        'image/jpeg', 'image/png', 'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
    }),
    rel('uploaded_by', 'users', true),
  ], { list: taskRule('task.'), view: taskRule('task.') });

  make('settings', [
    json('windows'), num('escalate_multiplier'), num('max_days'), num('active_count'),
    num('load_warning'), num('commitment_target'), num('digest_hour_ist'),
    json('e1_days'), num('e4_days'), num('f2_days'), num('f3_days'),
  ], { list: AUTH, view: AUTH, update: ADMIN });

  make('notification_log', [
    text('key', true), rel('user', 'users'), text('code'), rel('task', 'tasks'), date('sent'),
  ], {}, ['CREATE UNIQUE INDEX idx_notification_log_key ON notification_log (key)']);

  make('weekly_snapshots', [text('week', true), json('data')], {},
    ['CREATE UNIQUE INDEX idx_weekly_snapshots_week ON weekly_snapshots (week)']);
}, (app) => {
  for (const n of ['weekly_snapshots', 'notification_log', 'settings', 'attachments', 'next_actions',
    'task_events', 'tasks', 'review_presets', 'reviews', 'areas', 'categories']) {
    app.delete(app.findCollectionByNameOrId(n));
  }
  // revert the users extension (PocketBase defaults) so departments can be deleted
  const users = app.findCollectionByNameOrId('users');
  for (const f of ['department', 'role', 'manpower_access', 'active', 'must_change_password',
    'temp_password_expires', 'failed_logins', 'locked', 'details_confirmed', 'welcome_seen',
    'username', 'emp_code']) {
    const field = users.fields.getByName(f);
    if (field) users.fields.removeById(field.id);
  }
  users.removeIndex('idx_users_username');
  users.removeIndex('idx_users_emp_code');
  const nameField = users.fields.getByName('name');
  if (nameField) nameField.required = false;
  users.passwordAuth.identityFields = ['email'];
  users.authToken.duration = 1209600;
  users.listRule = 'id = @request.auth.id';
  users.viewRule = 'id = @request.auth.id';
  users.createRule = '';
  users.updateRule = 'id = @request.auth.id';
  users.deleteRule = 'id = @request.auth.id';
  app.save(users);
  app.delete(app.findCollectionByNameOrId('departments'));
});
