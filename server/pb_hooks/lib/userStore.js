// Hook-side helpers for account endpoints (users.pb.js). PocketBase/goja only.
var S = require('./taskStore.js');

var TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; // no 0 O 1 l I
var TEMP_HOURS = 72;
var MAX_FAILS = 5;

function genTempPassword() { return $security.randomStringWithAlphabet(10, TEMP_ALPHABET); }

// Date field value for "now + hours".
function inHours(h) { return new Date(Date.now() + h * 3600000).toISOString().replace('T', ' '); }

function parseStamp(s) { return s ? Date.parse(String(s).replace(' ', 'T')) : NaN; }

// Gives the user a new temp password: 72 h, must change, unlocked, old sessions end.
// Returns the plain password; the caller saves the record.
function applyTempPassword(rec) {
  var pw = genTempPassword();
  rec.setPassword(pw);
  rec.refreshTokenKey();
  rec.set('must_change_password', true);
  rec.set('temp_password_expires', inHours(TEMP_HOURS));
  rec.set('locked', false);
  rec.set('failed_logins', 0);
  return pw;
}

// Admin-only variant of S.run.
function adminRun(e, fn) {
  return S.run(e, function (ctx) {
    if (ctx.user.role !== 'admin') return S.fail(403, 'actor', 'Admin only');
    return fn(ctx);
  });
}

function findUser(app, id) {
  try { return app.findRecordById('users', id); } catch (err) { return null; }
}

// Row-checks spreadsheet rows against the users and departments already stored.
// Returns {results, depts}: checkImportRows output and a lowercase-name -> id map.
function checkRows(app, rows) {
  var imp = require('./importUsers.js');
  var existing = { empCodes: new Set(), usernames: new Set(), emails: new Set() };
  app.findAllRecords('users').forEach(function (u) {
    existing.empCodes.add(u.getString('emp_code'));
    existing.usernames.add(u.getString('username').toLowerCase());
    existing.emails.add(u.email().toLowerCase());
  });
  var depts = {};
  app.findAllRecords('departments').forEach(function (d) { depts[d.getString('name').trim().toLowerCase()] = d.id; });
  return { results: imp.checkImportRows(rows, existing, Object.keys(depts)), depts: depts };
}

// Sends a plain-text mail only when SMTP is enabled; never throws, never logs the body.
function sendMail(toAddresses, subject, text) {
  try {
    var settings = $app.settings();
    if (!settings.smtp.enabled || !toAddresses.length) return;
    $app.newMailClient().send(new MailerMessage({
      from: { address: settings.meta.senderAddress, name: settings.meta.senderName },
      to: toAddresses.map(function (a) { return { address: a }; }),
      subject: subject,
      text: text,
    }));
  } catch (err) {
    console.log('tt: mail failed: ' + subject);
  }
}

function sendWelcomeMail(email, name, username, tempPassword) {
  sendMail([email], 'Your CEL Task Tracker account',
    'Hello ' + name + ',\n\nYour Task Tracker account is ready.\n\n' +
    'Open: ' + $app.settings().meta.appURL + '\nUsername: ' + username + '\nTemporary password: ' + tempPassword + '\n\n' +
    'The temporary password works for 72 hours. You will be asked to choose your own password at first sign-in.\n');
}

// Lockout bookkeeping is all single SQL statements so concurrent sign-ins cannot lose counts.
// An attempt is reserved BEFORE the password is checked: the counter goes up first, and an
// attempt that would be the 6th unresolved one locks the account and is refused. Of any burst,
// only attempts whose reservation was 1..5 get to verify, so at most 4 other attempts can have
// failed when a correct password gets through. Wrong password -> the reservation stands and the
// account locks once 5 are recorded; correct password -> counter cleared only while unlocked.
function reserveAttempt(id) {
  $app.db().newQuery('UPDATE users SET failed_logins = COALESCE(failed_logins, 0) + 1, ' +
    'locked = CASE WHEN COALESCE(failed_logins, 0) + 1 > {:max} THEN 1 ELSE locked END WHERE id = {:id} AND locked = 0')
    .bind({ max: MAX_FAILS, id: id }).execute();
}
function lockIfFailedOut(id) {
  $app.db().newQuery('UPDATE users SET locked = 1 WHERE id = {:id} AND COALESCE(failed_logins, 0) >= {:max}')
    .bind({ max: MAX_FAILS, id: id }).execute();
}
// True when the counter was cleared (user still unlocked).
function clearIfUnlocked(id) {
  const res = $app.db().newQuery('UPDATE users SET failed_logins = 0 WHERE id = {:id} AND locked = 0')
    .bind({ id: id }).execute();
  return res.rowsAffected() > 0;
}

module.exports = {
  reserveAttempt: reserveAttempt,
  lockIfFailedOut: lockIfFailedOut,
  clearIfUnlocked: clearIfUnlocked,
  MAX_FAILS: MAX_FAILS,
  genTempPassword: genTempPassword,
  inHours: inHours,
  parseStamp: parseStamp,
  applyTempPassword: applyTempPassword,
  adminRun: adminRun,
  findUser: findUser,
  checkRows: checkRows,
  sendMail: sendMail,
  sendWelcomeMail: sendWelcomeMail,
};
