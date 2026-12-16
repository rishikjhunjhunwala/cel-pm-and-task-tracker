/// <reference path="../pb_data/types.d.ts" />
// Admin settings (Task 13): the admin adds departments and project categories and can
// toggle a category's `active` flag. Everything else about these collections is unchanged.
const ADMIN =
  '@request.auth.id != "" && @request.auth.active = true && @request.auth.locked = false' +
  ' && @request.auth.must_change_password = false && @request.auth.role = "admin"';
// Only project categories can be added, never restricted ones; `kind` and `restricted` of
// existing categories are fixed (clearing `restricted` on Manpower would expose its tasks).
const NOT_RESTRICTED = '(@request.body.restricted:isset = false || @request.body.restricted = false)';
const CREATE = ADMIN + ' && @request.body.kind = "project" && ' + NOT_RESTRICTED;
const UPDATE = ADMIN + ' && @request.body.kind:isset = false && @request.body.restricted:isset = false';

migrate((app) => {
  const departments = app.findCollectionByNameOrId('departments');
  departments.createRule = ADMIN;
  app.save(departments);

  const categories = app.findCollectionByNameOrId('categories');
  categories.createRule = CREATE;
  categories.updateRule = UPDATE;
  app.save(categories);
}, (app) => {
  const departments = app.findCollectionByNameOrId('departments');
  departments.createRule = null;
  app.save(departments);

  const categories = app.findCollectionByNameOrId('categories');
  categories.createRule = null;
  categories.updateRule = null;
  app.save(categories);
});
