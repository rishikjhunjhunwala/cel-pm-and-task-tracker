// Reading and writing the user-import spreadsheet, in the browser only (SheetJS is loaded on demand).
export interface ImportRow {
  empCode: string;
  name: string;
  username: string;
  email: string;
  department: string;
  role: string;
  manpower: string;
}

export const TEMPLATE_COLUMNS = ['Employee code', 'Full name', 'Username', 'Email', 'Department', 'Role', 'Manpower access'] as const;
const KEYS: (keyof ImportRow)[] = ['empCode', 'name', 'username', 'email', 'department', 'role', 'manpower'];

export const MAX_BYTES = 1024 * 1024;
export const MAX_ROWS = 500;

export class FileProblem extends Error {}

/** Header + data cells (as in the sheet) -> rows. Columns are found by header name, any order. */
export function rowsFromSheet(cells: unknown[][]): ImportRow[] {
  const head = (cells[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
  const at = TEMPLATE_COLUMNS.map((c) => head.indexOf(c.toLowerCase()));
  const missing = TEMPLATE_COLUMNS.filter((_, i) => at[i] < 0);
  if (missing.length) throw new FileProblem(`The first row must have these columns: ${missing.join(', ')}. Download the template and use it.`);
  const rows = cells.slice(1).map((r) => {
    const row = {} as ImportRow;
    KEYS.forEach((k, i) => {
      row[k] = String(r[at[i]] ?? '').trim();
    });
    return row;
  });
  while (rows.length && KEYS.every((k) => !rows[rows.length - 1][k])) rows.pop(); // trailing blank rows
  if (!rows.length) throw new FileProblem('The file has no user rows.');
  if (rows.length > MAX_ROWS) throw new FileProblem(`The file has ${rows.length} rows. Import at most ${MAX_ROWS} users at a time.`);
  return rows;
}

/** Parses an uploaded .xlsx or .csv. Throws FileProblem with a message fit to show the admin. */
export async function parseUserFile(file: File): Promise<ImportRow[]> {
  if (!/\.(xlsx|csv)$/i.test(file.name)) throw new FileProblem('Choose an .xlsx or .csv file.');
  if (file.size > MAX_BYTES) throw new FileProblem('The file is larger than 1 MB. Split it into smaller files.');
  const XLSX = await import('xlsx');
  let cells: unknown[][];
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    cells = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true });
  } catch {
    throw new FileProblem('This file could not be read. Use the template (.xlsx or .csv).');
  }
  return rowsFromSheet(cells);
}

export async function downloadTemplate() {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...TEMPLATE_COLUMNS]]), 'Users');
  const notes = [
    ['Column', 'Rule'],
    ['Employee code', 'Required, unique. Existing codes are skipped, never overwritten.'],
    ['Full name', 'Required.'],
    ['Username', 'Required, unique, e.g. a.ghosh.'],
    ['Email', 'Required.'],
    ['Department', 'Must match a department in Settings.'],
    ['Role', 'User, HOD or Admin.'],
    ['Manpower access', 'Y or N (blank means N).'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(notes), 'Notes');
  XLSX.writeFile(wb, 'user-import-template.xlsx');
}
