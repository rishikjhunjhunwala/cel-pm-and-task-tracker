// Builds release/cel-task-tracker-<date>.zip for the CEL Windows server:
// pocketbase.exe (windows_amd64, checksum-verified), pb_hooks, pb_migrations, pb_public (built web), deploy/.
// Usage: npm run release
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

// Date in IST so the file name matches the day IT sees.
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

run('npm', ['run', 'web:build']);
const publicDir = join(root, 'server', 'pb_public');
rmSync(publicDir, { recursive: true, force: true });
cpSync(join(root, 'web', 'dist'), publicDir, { recursive: true });

// pb:get verifies the official checksum; fetch only when the Windows binary is not already present.
const exe = join(root, 'server', 'pocketbase.exe');
if (!existsSync(exe)) run('node', ['scripts/get-pocketbase.mjs', 'windows_amd64']);

const name = `cel-task-tracker-${date}`;
const stage = join(root, 'release', '.stage');
const pkg = join(stage, 'cel-task-tracker');
rmSync(stage, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });
cpSync(exe, join(pkg, 'pocketbase.exe'));
for (const d of ['pb_hooks', 'pb_migrations', 'pb_public']) cpSync(join(root, 'server', d), join(pkg, d), { recursive: true });
cpSync(join(root, 'deploy'), join(pkg, 'deploy'), { recursive: true });

const zip = join(root, 'release', `${name}.zip`);
rmSync(zip, { force: true });
// Contents sit at the zip root (no wrapper folder): IT unzips straight into C:\cel-task-tracker.
if (process.platform === 'win32') run('tar', ['-a', '-cf', zip, '-C', pkg, '.']);
else run('zip', ['-q', '-r', zip, '.'], pkg);
rmSync(stage, { recursive: true, force: true });
console.log(`Release written to ${zip}`);
