/// <reference path="../pb_data/types.d.ts" />
// Accounts: sign-in lockout, first sign-in, leavers, bulk import. Helpers in lib/userStore.js.

// Usernames and emails are stored lowercase, whoever writes them (superuser, dashboard, import).
const lowerIdentity = (e) => {
  for (const f of ['username', 'email']) {
    const v = e.record.getString(f);
    if (v && v !== v.toLowerCase()) e.record.set(f, v.toLowerCase());
  }
  e.next();
};
onRecordCreate(lowerIdentity, 'users');
onRecordUpdate(lowerIdentity, 'users');

// Sign-in gate. Wrong passwords keep PocketBase's generic failure; 5 in a row lock the account.
// The user is resolved case-insensitively and the gates always run on that record. The
// failure counter is an atomic SQL update (concurrent attempts must not lose counts).
onRecordAuthWithPasswordRequest((e) => {
  const U = require(__hooks + '/lib/userStore.js');
  const id = String(e.identity || '').trim().toLowerCase();
  const found = new Record();
  try {
    $app.recordQuery('users')
      .andWhere($dbx.exp('LOWER(username) = {:i} OR LOWER(email) = {:i}', { i: id }))
      .limit(1).one(found);
  } catch (err) {
    return e.next(); // nobody by that name: PocketBase's generic failure
  }
  const check = (rec) => {
    if (rec.getBool('locked')) throw new BadRequestError('Account locked. Contact the admin.');
    if (!rec.getBool('active')) throw new BadRequestError('Account inactive. Contact the admin.');
    if (rec.getBool('must_change_password')) {
      const exp = U.parseStamp(rec.getString('temp_password_expires'));
      if (!isNaN(exp) && exp < Date.now()) throw new BadRequestError('Temporary password expired. Contact the admin.');
    }
  };
  check(found);
  U.reserveAttempt(found.id);
  const user = $app.findRecordById('users', found.id); // read back after the reservation
  check(user); // a lock set by this or a concurrent attempt refuses here
  e.record = user; // PocketBase skips its own exact-match lookup
  if (!user.validatePassword(String(e.password))) {
    U.lockIfFailedOut(user.id);
    e.next(); // PocketBase's generic failure
    throw new BadRequestError('Failed to authenticate.');
  }
  if (!U.clearIfUnlocked(user.id)) throw new BadRequestError('Account locked. Contact the admin.');
  e.next();
}, 'users');

// Token refresh gate (a 30-day token must not outlive a lock, deactivation or expired temp password).
onRecordAuthRefreshRequest((e) => {
  const U = require(__hooks + '/lib/userStore.js');
  const rec = $app.findRecordById('users', e.record.id);
  if (rec.getBool('locked')) throw new ForbiddenError('Account locked. Contact the admin.');
  if (!rec.getBool('active')) throw new ForbiddenError('Account inactive. Contact the admin.');
  if (rec.getBool('must_change_password')) {
    const exp = U.parseStamp(rec.getString('temp_password_expires'));
    if (!isNaN(exp) && exp < Date.now()) throw new ForbiddenError('Temporary password expired. Contact the admin.');
  }
  e.next();
}, 'users');

// No self-service password reset (spec 3.2): the admin issues a new temporary password.
onRecordRequestPasswordResetRequest(() => { throw new ForbiddenError('Contact the admin.'); }, 'users');
onRecordConfirmPasswordResetRequest(() => { throw new ForbiddenError('Contact the admin.'); }, 'users');
// PocketBase checks a confirm token before the hook above runs; refuse the route itself too.
routerUse((e) => {
  const m = /^\/api\/collections\/([^/]+)\/(request|confirm)-password-reset\/?$/.exec(e.request.url.path);
  if (m && (m[1] === 'users' || m[1] === $app.findCollectionByNameOrId('users').id)) {
    throw new ForbiddenError('Contact the admin.');
  }
  return e.next();
});

// Current user, including the first-sign-in flags the web app routes on.
routerAdd('GET', '/api/tt/me', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.run(e, (c) => {
    const u = c.app.findRecordById('users', c.user.id);
    return {
      body: {
        user: {
          id: u.id, name: u.getString('name'), username: u.getString('username'), email: u.email(),
          emp_code: u.getString('emp_code'), department: u.getString('department'),
          role: u.getString('role'), manpower_access: u.getBool('manpower_access'),
          must_change_password: u.getBool('must_change_password'),
          details_confirmed: u.getBool('details_confirmed'), welcome_seen: u.getBool('welcome_seen'),
        },
      },
    };
  }, { allowMustChange: true });
});

// Sets the user's own password (first sign-in or later). Returns a fresh token.
routerAdd('POST', '/api/tt/me/password', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.run(e, (c) => {
    const pw = c.body.newPassword;
    if (typeof pw !== 'string' || pw.length < 8) return S.fail(400, 'newPassword', 'Password must be at least 8 characters');
    const u = c.app.findRecordById('users', c.user.id);
    if (!u.getBool('must_change_password') && !(typeof c.body.currentPassword === 'string' && u.validatePassword(c.body.currentPassword))) {
      return S.fail(400, 'currentPassword', 'Current password is wrong');
    }
    if (u.validatePassword(pw)) return S.fail(400, 'newPassword', 'Choose a password different from the temporary one');
    u.setPassword(pw);
    u.refreshTokenKey();
    u.set('must_change_password', false);
    u.set('temp_password_expires', '');
    u.set('failed_logins', 0);
    c.app.save(u);
    return { body: { token: u.newAuthToken() } };
  }, { allowMustChange: true });
});

// "Are these your details?" Not OK -> mail the admins (only when SMTP is enabled).
routerAdd('POST', '/api/tt/me/confirm-details', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return S.run(e, (c) => {
    const ok = c.body.ok === true;
    const note = S.blank(c.body.note) ? '' : String(c.body.note).trim();
    const u = c.app.findRecordById('users', c.user.id);
    if (ok) {
      u.set('details_confirmed', true);
      c.app.save(u);
    }
    const who = u.getString('name') + ' (' + u.getString('username') + ', ' + u.getString('emp_code') + ')';
    const admins = c.app.findRecordsByFilter('users', 'role = "admin" && active = true', '', 0, 0).map((a) => a.email());
    return {
      body: { ok: true },
      after: ok ? null : () => U.sendMail(admins, 'Task Tracker: details need correcting',
        who + ' says their account details are wrong.\n\nNote: ' + (note || '(none)') + '\n'),
    };
  });
});

routerAdd('POST', '/api/tt/me/welcome-seen', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  return S.run(e, (c) => {
    const u = c.app.findRecordById('users', c.user.id);
    u.set('welcome_seen', true);
    c.app.save(u);
    return { body: { ok: true } };
  });
});

// Bulk import. rows -> checkImportRows; mode all_or_nothing creates none if any row is an
// error or duplicate (rows that already exist are skipped either way).
routerAdd('POST', '/api/tt/users/import/check', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    if (!Array.isArray(c.body.rows)) return S.fail(400, 'rows', 'Rows are required');
    return { body: { results: U.checkRows(c.app, c.body.rows).results } };
  });
});

// Full user list for the Settings screen (email and lock state are not in the public list).
routerAdd('GET', '/api/tt/admin/users', (e) => {
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => ({
    body: {
      users: c.app.findAllRecords('users').map((u) => ({
        id: u.id, emp_code: u.getString('emp_code'), name: u.getString('name'), username: u.getString('username'),
        email: u.email(), department: u.getString('department'), role: u.getString('role'),
        manpower_access: u.getBool('manpower_access'), active: u.getBool('active'), locked: u.getBool('locked'),
        must_change_password: u.getBool('must_change_password'),
      })),
    },
  }));
});

// Edit an existing user. Employee code and username are fixed after creation.
routerAdd('POST', '/api/tt/users/{id}/update', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const u = U.findUser(c.app, e.request.pathValue('id'));
    if (!u) return S.fail(404, 'id', 'User not found');
    const b = c.body;
    const name = S.blank(b.name) ? '' : String(b.name).trim();
    const email = S.blank(b.email) ? '' : String(b.email).trim().toLowerCase();
    const errors = [];
    if (!name) errors.push({ field: 'name', msg: 'Name is required' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push({ field: 'email', msg: 'Enter a valid email address' });
    else if (c.app.findAllRecords('users').some((o) => o.id !== u.id && o.email().toLowerCase() === email)) {
      errors.push({ field: 'email', msg: 'Email already used by another user' });
    }
    let dept = null;
    try { dept = S.blank(b.department) ? null : c.app.findRecordById('departments', b.department); } catch (err) { dept = null; }
    if (!dept) errors.push({ field: 'department', msg: 'Choose a department' });
    if (['user', 'hod', 'admin'].indexOf(b.role) < 0) errors.push({ field: 'role', msg: 'Choose a role' });
    if (errors.length) return S.invalid(errors);

    const oldRole = u.getString('role');
    if (b.role !== oldRole) {
      if (u.id === c.user.id) return S.fail(400, 'role', 'You cannot change your own role');
      if (oldRole === 'admin' && u.getBool('active') &&
        !c.app.findRecordsByFilter('users', 'role = "admin" && active = true && id != {:id}', '', 1, 0, { id: u.id }).length) {
        return S.fail(400, 'role', 'There must be at least one active admin');
      }
    }
    u.set('name', name);
    u.set('email', email);
    u.set('department', dept.id);
    u.set('role', b.role);
    u.set('manpower_access', b.manpowerAccess === true);
    c.app.save(u);
    return { body: { id: u.id } };
  });
});

// SMTP status for the Email settings tab. Credentials stay in the PocketBase superuser panel.
routerAdd('GET', '/api/tt/admin/mail-status', (e) => {
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const st = $app.settings();
    return { body: { enabled: !!st.smtp.enabled, host: String(st.smtp.host || ''), senderAddress: String(st.meta.senderAddress || '') } };
  });
});

// Sends a test email to the calling admin.
routerAdd('POST', '/api/tt/admin/test-mail', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const M = require(__hooks + '/lib/mailer.js');
  const auth = S.requireUser(e);
  if (auth.errors) return e.json(auth.status, { errors: auth.errors });
  if (auth.user.role !== 'admin') return e.json(403, { errors: [{ field: 'actor', msg: 'Admin only' }] });
  const to = $app.findRecordById('users', auth.user.id).email();
  try {
    const sent = M.sendMail($app, to, 'Task Tracker: test email', 'This is a test email from the CEL Task Tracker. Email is working.\n');
    if (!sent) return e.json(400, { errors: [{ field: 'smtp', msg: 'Email is not enabled. Ask IT to enable SMTP in the PocketBase admin panel.' }] });
  } catch (err) {
    console.log('tt: test mail failed');
    return e.json(502, { errors: [{ field: 'smtp', msg: 'The test email could not be sent. Check the SMTP settings.' }] });
  }
  return e.json(200, { ok: true, to: to });
});

routerAdd('POST', '/api/tt/users/import', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  const imp = require(__hooks + '/lib/importUsers.js');
  return U.adminRun(e, (c) => {
    const b = c.body;
    if (!Array.isArray(b.rows)) return S.fail(400, 'rows', 'Rows are required');
    if (b.mode !== 'ready_only' && b.mode !== 'all_or_nothing') return S.fail(400, 'mode', 'Mode must be ready_only or all_or_nothing');
    const checked = U.checkRows(c.app, b.rows);
    const results = checked.results;
    const depts = checked.depts;
    const skipped = results.filter((r) => r.status !== 'ready');
    const blocked = b.mode === 'all_or_nothing' && results.some((r) => r.status === 'error' || r.status === 'duplicate');
    if (blocked) return { body: { created: [], skipped: skipped, aborted: true } };

    const coll = c.app.findCollectionByNameOrId('users');
    const created = [];
    const mails = [];
    results.forEach((r) => {
      if (r.status !== 'ready') return;
      const n = imp.normalizeRow(b.rows[r.row - 2]);
      const rec = new Record(coll);
      rec.set('emp_code', n.emp_code);
      rec.set('name', n.name);
      rec.set('username', n.username);
      rec.set('email', n.email);
      rec.set('department', depts[n.department.toLowerCase()]);
      rec.set('role', n.role);
      rec.set('manpower_access', n.manpower_access);
      rec.set('active', true);
      rec.set('verified', true);
      rec.set('details_confirmed', false);
      rec.set('welcome_seen', false);
      const pw = U.applyTempPassword(rec);
      c.app.save(rec);
      created.push({ id: rec.id, username: n.username, tempPassword: pw });
      mails.push({ email: n.email, name: n.name, username: n.username, pw: pw });
    });
    return {
      body: { created: created, skipped: skipped },
      after: b.sendWelcome ? () => mails.forEach((m) => U.sendWelcomeMail(m.email, m.name, m.username, m.pw)) : null,
    };
  });
});

routerAdd('POST', '/api/tt/users/{id}/reset-password', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const u = U.findUser(c.app, e.request.pathValue('id'));
    if (!u) return S.fail(404, 'id', 'User not found');
    const pw = U.applyTempPassword(u);
    c.app.save(u);
    return { body: { id: u.id, tempPassword: pw, expires: u.getString('temp_password_expires') } };
  });
});

routerAdd('POST', '/api/tt/users/{id}/unlock', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const u = U.findUser(c.app, e.request.pathValue('id'));
    if (!u) return S.fail(404, 'id', 'User not found');
    u.set('locked', false);
    u.set('failed_logins', 0);
    c.app.save(u);
    return { body: { id: u.id } };
  });
});

// Leaver (Rule 8.12): owned open tasks become Unassigned, assigned open and done tasks move to the
// first active admin. Same bookkeeping as /reassign. Users are never deleted.
routerAdd('POST', '/api/tt/users/{id}/deactivate', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const u = U.findUser(c.app, e.request.pathValue('id'));
    if (!u) return S.fail(404, 'id', 'User not found');
    if (u.id === c.user.id) return S.fail(400, 'id', 'You cannot deactivate yourself');
    const admins = c.app.findRecordsByFilter('users', 'role = "admin" && active = true && id != {:u}', 'created,id', 1, 0, { u: u.id });
    if (!admins.length) return S.fail(400, 'id', 'No other active admin to take over assigned tasks');
    const admin = admins[0];

    u.set('active', false);
    c.app.save(u);
    const owned = S.openTasksOf(c.app, u.id);
    owned.forEach((rec) => {
      rec.set('owner', '');
      rec.set('rank', 0);
      rec.set('rank_override', 0);
      c.app.save(rec);
      S.retirePendingNextActions(c.app, rec.id, c.today);
      S.addEvent(c.app, rec.id, c.user.id, 'reassign', 'system', { from: u.id, to: null, reason: 'Owner deactivated' });
    });
    // Done tasks too: they wait for the assigner's verification.
    const assigned = c.app.findRecordsByFilter('tasks',
      'assigner = {:a} && (status = "open" || status = "in_progress" || status = "waiting" || status = "done")', '', 0, 0, { a: u.id });
    assigned.forEach((rec) => {
      rec.set('assigner', admin.id);
      c.app.save(rec);
      S.addEvent(c.app, rec.id, c.user.id, 'reassign', 'system',
        { field: 'assigner', from: u.id, to: admin.id, reason: 'Assigner deactivated' });
    });
    return { body: { id: u.id, unassigned: owned.length, reassignedAssigner: assigned.length } };
  });
});

// Rejoiner: the account works again (same username, password unchanged). Tasks that were
// unassigned or moved at deactivation stay where they are.
routerAdd('POST', '/api/tt/users/{id}/reactivate', (e) => {
  const S = require(__hooks + '/lib/taskStore.js');
  const U = require(__hooks + '/lib/userStore.js');
  return U.adminRun(e, (c) => {
    const u = U.findUser(c.app, e.request.pathValue('id'));
    if (!u) return S.fail(404, 'id', 'User not found');
    if (u.getBool('active')) return S.fail(400, 'id', 'This user is already active');
    u.set('active', true);
    c.app.save(u);
    return { body: { id: u.id } };
  });
});
