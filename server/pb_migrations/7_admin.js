/// <reference path="../pb_data/types.d.ts" />
// Admin settings (Task 13): the admin adds departments and project categories and can
// toggle a category's `active` flag. Everything else about these collections is unchanged.
const ADMIN = '@request.auth.id != "" && @request.auth.active = true && @request.auth.role = "admin"';

migrate((app) => {
  const departments = app.findCollectionByNameOrId('departments');
  departments.createRule = ADMIN;
  app.save(departments);

  const categories = app.findCollectionByNameOrId('categories');
  categories.createRule = ADMIN;
  categories.updateRule = ADMIN;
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
