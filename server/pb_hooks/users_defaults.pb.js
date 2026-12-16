// users.active defaults to true when the create request does not supply it.
onRecordCreateRequest((e) => {
  const body = e.requestInfo().body;
  if (body.active === undefined || body.active === null || body.active === '') {
    e.record.set('active', true);
  }
  e.next();
}, 'users');
