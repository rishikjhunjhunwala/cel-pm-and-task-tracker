// Downloads the PocketBase release pinned in server/PB_VERSION into server/.
// Usage: node scripts/get-pocketbase.mjs [os_arch]   (e.g. windows_amd64)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = join(root, 'server');
const version = readFileSync(join(serverDir, 'PB_VERSION'), 'utf8').trim();

const osName = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[process.platform];
const arch = { arm64: 'arm64', x64: 'amd64' }[process.arch];
const target = process.argv[2] || `${osName}_${arch}`;
const supported = ['darwin_arm64', 'darwin_amd64', 'linux_amd64', 'windows_amd64'];
if (!supported.includes(target)) {
  console.error(`Unsupported platform "${target}". Supported: ${supported.join(', ')}`);
  process.exit(1);
}

const base = `https://github.com/pocketbase/pocketbase/releases/download/v${version}`;
const zipName = `pocketbase_${version}_${target}.zip`;
const exe = target.startsWith('windows') ? 'pocketbase.exe' : 'pocketbase';

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const tmp = mkdtempSync(join(tmpdir(), 'pbget-'));
try {
  const zip = await get(`${base}/${zipName}`);
  const sums = (await get(`${base}/checksums.txt`)).toString('utf8');
  const line = sums.split('\n').find((l) => l.trim().endsWith(zipName));
  if (!line) throw new Error(`No checksum for ${zipName} in checksums.txt`);
  const expected = line.trim().split(/\s+/)[0];
  const actual = createHash('sha256').update(zip).digest('hex');
  if (expected !== actual) throw new Error(`Checksum mismatch for ${zipName}`);

  const zipPath = join(tmp, zipName);
  writeFileSync(zipPath, zip);
  if (process.platform === 'win32') execFileSync('tar', ['-xf', zipPath, '-C', tmp]);
  else execFileSync('unzip', ['-o', '-q', zipPath, '-d', tmp]);

  const dest = join(serverDir, exe);
  renameSync(join(tmp, exe), dest);
  if (exe === 'pocketbase') chmodSync(dest, 0o755);
  console.log(`PocketBase ${version} (${target}) installed at ${dest}; checksum OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
