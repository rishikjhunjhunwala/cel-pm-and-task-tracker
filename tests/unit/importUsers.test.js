import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { checkImportRows } = require('../../server/pb_hooks/lib/importUsers.js');

const DEPTS = ['Maintenance', 'Purchase', 'HR'];
const none = () => ({ empCodes: new Set(), usernames: new Set(), emails: new Set() });
const row = (o) => Object.assign({
  empCode: 'E1', name: 'Asha', username: 'asha', email: 'asha@x.com',
  department: 'Maintenance', role: 'User', manpower: 'N',
}, o);

describe('checkImportRows', () => {
  it('accepts a good row (row 2 is the first data row)', () => {
    expect(checkImportRows([row()], none(), DEPTS)).toEqual([{ row: 2, status: 'ready', msg: '' }]);
  });
  it('flags a missing email', () => {
    const r = checkImportRows([row({ email: '' })], none(), DEPTS)[0];
    expect(r.status).toBe('error');
    expect(r.msg).toBe('email missing');
  });
  it('flags an unknown department', () => {
    const r = checkImportRows([row({ department: 'Purchse' })], none(), DEPTS)[0];
    expect(r).toMatchObject({ status: 'error', msg: 'unknown department' });
  });
  it('flags a repeated emp code in the file as a duplicate of the first row', () => {
    const r = checkImportRows([row(), row({ username: 'b', email: 'b@x.com' })], none(), DEPTS);
    expect(r[1]).toMatchObject({ row: 3, status: 'duplicate', msg: 'Duplicate of row 2' });
  });
  it('marks emp codes, usernames and emails already in the DB as exists', () => {
    const ex = none();
    ex.empCodes.add('E1');
    expect(checkImportRows([row()], ex, DEPTS)[0].status).toBe('exists');
    const ex2 = none();
    ex2.usernames.add('asha');
    expect(checkImportRows([row({ empCode: 'E9' })], ex2, DEPTS)[0].status).toBe('exists');
    const ex3 = none();
    ex3.emails.add('asha@x.com');
    expect(checkImportRows([row({ empCode: 'E9', username: 'q' })], ex3, DEPTS)[0].status).toBe('exists');
  });
  it('rejects an unknown role, accepts roles case-insensitively', () => {
    expect(checkImportRows([row({ role: 'Manager' })], none(), DEPTS)[0].status).toBe('error');
    ['HOD', 'admin', 'User'].forEach((role) =>
      expect(checkImportRows([row({ role })], none(), DEPTS)[0].status).toBe('ready'));
  });
  it('accepts Y/N/y/n/Yes/No for manpower, rejects others', () => {
    ['Y', 'N', 'y', 'n', 'Yes', 'No'].forEach((manpower) =>
      expect(checkImportRows([row({ manpower })], none(), DEPTS)[0].status).toBe('ready'));
    expect(checkImportRows([row({ manpower: 'maybe' })], none(), DEPTS)[0].status).toBe('error');
  });
});
