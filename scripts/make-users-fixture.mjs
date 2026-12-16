// Regenerates tests/fixtures/users.xlsx, the sample import file for the admin e2e test:
// 8 rows -> 5 ready, 2 errors (bad email, unknown department), 1 duplicate (repeats E-2005).
// Run: node scripts/make-users-fixture.mjs   (uses the SheetJS build in web/package.json)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const XLSX = createRequire(import.meta.url)('xlsx');

const header = ['Employee code', 'Full name', 'Username', 'Email', 'Department', 'Role', 'Manpower access'];
const rows = [
  ['E-2001', 'Meera Iyer', 'm.iyer', 'meera.iyer@example.com', 'Maintenance', 'User', 'N'],
  ['E-2002', 'Rohan Desai', 'r.desai', 'rohan.desai@example.com', 'Stores', 'User', 'N'],
  ['E-2003', 'Kavita Menon', 'k.menon', 'kavita.menon@example.com', 'Production', 'HOD', 'N'],
  ['E-2004', 'Sanjay Kulkarni', 's.kulkarni', 'sanjay.kulkarni@example.com', 'Quality', 'User', 'Y'],
  ['E-2005', 'Divya Nair', 'd.nair', 'divya.nair@example.com', 'Purchase', 'User', 'N'],
  ['E-2006', 'Imran Sheikh', 'i.sheikh', 'imran.sheikh-at-example.com', 'Maintenance', 'User', 'N'],
  ['E-2007', 'Pooja Rane', 'p.rane', 'pooja.rane@example.com', 'Packaging', 'User', 'N'],
  ['E-2005', 'Divya Nair', 'd.nair2', 'divya.nair2@example.com', 'Purchase', 'User', 'N'],
];

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Users');
mkdirSync(resolve(root, 'tests/fixtures'), { recursive: true });
XLSX.writeFile(wb, resolve(root, 'tests/fixtures/users.xlsx'));
console.log('wrote tests/fixtures/users.xlsx');
