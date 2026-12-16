/// <reference path="../pb_data/types.d.ts" />
// Review meetings (Task 11): admin sees all reviews; an HOD sees those they chaired or attended (writes go through
// /api/tt/reviews endpoints), and task_events gets the `review_entry` type
// (next action / priority / rank agreed in a review).
const RULE =
  '@request.auth.id != "" && @request.auth.active = true && @request.auth.locked = false' +
  ' && @request.auth.must_change_password = false' +
  ' && (@request.auth.role = "admin" || (@request.auth.role = "hod" && (chair = @request.auth.id || present ~ @request.auth.id)))';

migrate((app) => {
  const reviews = app.findCollectionByNameOrId('reviews');
  reviews.listRule = RULE;
  reviews.viewRule = RULE;
  app.save(reviews);

  const events = app.findCollectionByNameOrId('task_events');
  const type = events.fields.getByName('type');
  if (type.values.indexOf('review_entry') < 0) type.values = type.values.concat(['review_entry']);
  app.save(events);
}, (app) => {
  const reviews = app.findCollectionByNameOrId('reviews');
  reviews.listRule = null;
  reviews.viewRule = null;
  app.save(reviews);

  const events = app.findCollectionByNameOrId('task_events');
  const type = events.fields.getByName('type');
  type.values = type.values.filter((v) => v !== 'review_entry');
  app.save(events);
});
