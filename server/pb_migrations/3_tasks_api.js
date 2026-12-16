/// <reference path="../pb_data/types.d.ts" />
// Task endpoints support (Task 6):
// - next_actions.outcome gains 'replaced' (superseded before its date, Rule 8.6 ruling).
// - attachments: owner or support of the task may upload, as themselves; restricted
//   (Manpower) tasks also need manpower_access or admin, as in the task visibility rule.
// - tasks and next_actions get a `created` autodate (update baseline, history order).
const ATTACH_CREATE =
  '@request.auth.id != "" && @request.auth.active = true && ' +
  '(task.category.restricted = false || @request.auth.manpower_access = true || @request.auth.role = "admin") && ' +
  '(task.owner = @request.auth.id || task.support.id ?= @request.auth.id) && ' +
  '@request.body.uploaded_by = @request.auth.id';

migrate((app) => {
  const na = app.findCollectionByNameOrId('next_actions');
  na.fields.getByName('outcome').values = ['pending', 'kept', 'not_kept', 'replaced'];
  na.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }));
  app.save(na);

  const tasks = app.findCollectionByNameOrId('tasks');
  tasks.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }));
  app.save(tasks);

  const att = app.findCollectionByNameOrId('attachments');
  att.createRule = ATTACH_CREATE;
  app.save(att);
}, (app) => {
  const att = app.findCollectionByNameOrId('attachments');
  att.createRule = null;
  app.save(att);

  const tasks = app.findCollectionByNameOrId('tasks');
  tasks.fields.removeById(tasks.fields.getByName('created').id);
  app.save(tasks);

  const na = app.findCollectionByNameOrId('next_actions');
  na.fields.removeById(na.fields.getByName('created').id);
  na.fields.getByName('outcome').values = ['pending', 'kept', 'not_kept'];
  app.save(na);
});
