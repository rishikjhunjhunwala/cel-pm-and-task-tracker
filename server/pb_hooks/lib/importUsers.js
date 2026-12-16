// Validation of spreadsheet rows for the bulk user import. Pure ES2015 CommonJS (shared
// with the web app); no clock, no PocketBase globals.
//
// A row is {empCode, name, username, email, department, role, manpower} (strings).
// Result entries carry `row` = spreadsheet row number (header is row 1, first data row 2).
var ROLES = ['user', 'hod', 'admin'];

function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }

// Y/N/Yes/No in any case -> true/false; anything else -> null. Blank means No.
function parseManpower(v) {
  var s = str(v).toLowerCase();
  if (s === '' || s === 'n' || s === 'no') return false;
  if (s === 'y' || s === 'yes') return true;
  return null;
}

// Row -> stored shape (username/email lowercase, role lowercase, manpower boolean).
function normalizeRow(r) {
  return {
    emp_code: str(r.empCode),
    name: str(r.name),
    username: str(r.username).toLowerCase(),
    email: str(r.email).toLowerCase(),
    department: str(r.department),
    role: str(r.role).toLowerCase(),
    manpower_access: parseManpower(r.manpower) === true,
  };
}

function checkImportRows(rows, existing, departments) {
  var depts = {};
  (departments || []).forEach(function (d) { depts[String(d).trim().toLowerCase()] = true; });
  var seen = { emp: {}, user: {}, mail: {} };
  var out = [];

  rows.forEach(function (raw, i) {
    var rowNo = i + 2;
    var n = normalizeRow(raw);
    var errors = [];
    if (!n.emp_code) errors.push('emp code missing');
    if (!n.name) errors.push('name missing');
    if (!n.username) errors.push('username missing');
    if (!n.email) errors.push('email missing');
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(n.email)) errors.push('invalid email');
    if (!n.department) errors.push('department missing');
    else if (!depts[n.department.toLowerCase()]) errors.push('unknown department');
    if (!n.role) errors.push('role missing');
    else if (ROLES.indexOf(n.role) < 0) errors.push('unknown role');
    if (parseManpower(raw.manpower) === null) errors.push('manpower must be Y or N');

    if (errors.length) { out.push({ row: rowNo, status: 'error', msg: errors.join('; ') }); return; }

    var first = seen.emp[n.emp_code] || seen.user[n.username] || seen.mail[n.email];
    if (first) { out.push({ row: rowNo, status: 'duplicate', msg: 'Duplicate of row ' + first }); return; }
    seen.emp[n.emp_code] = seen.user[n.username] = seen.mail[n.email] = rowNo;

    if (existing.empCodes.has(n.emp_code)) {
      out.push({ row: rowNo, status: 'exists', msg: 'Employee code already exists' });
    } else if (existing.usernames.has(n.username)) {
      out.push({ row: rowNo, status: 'exists', msg: 'Username already exists' });
    } else if (existing.emails.has(n.email)) {
      out.push({ row: rowNo, status: 'exists', msg: 'Email already exists' });
    } else {
      out.push({ row: rowNo, status: 'ready', msg: '' });
    }
  });
  return out;
}

module.exports = { checkImportRows: checkImportRows, normalizeRow: normalizeRow, parseManpower: parseManpower };
