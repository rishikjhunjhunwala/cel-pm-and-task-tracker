import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const hostBinary = join(root, 'server', process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase');

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.once('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => res(port));
    });
  });
}

it('release zip unpacks and serves the API and the built web app', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'cel-release-'));
  let proc: ChildProcess | undefined;
  try {
    execFileSync('node', ['scripts/build-release.mjs'], { cwd: root, stdio: 'pipe' });
    const releaseDir = join(root, 'release');
    const zips = readdirSync(releaseDir).filter((f) => /^cel-task-tracker-\d{4}-\d{2}-\d{2}\.zip$/.test(f)).sort();
    expect(zips.length).toBeGreaterThan(0);
    const unpack = join(tmp, 'unpacked');
    execFileSync('unzip', ['-q', join(releaseDir, zips[zips.length - 1]), '-d', unpack]);

    for (const p of ['pocketbase.exe', 'pb_hooks/cron.pb.js', 'pb_migrations', 'pb_public/index.html',
      'deploy/README-IT.md', 'deploy/caddy/Caddyfile', 'deploy/winsw/cel-task-tracker.xml',
      'deploy/backup/copy-backups.ps1', 'deploy/cloudflared/config.yml', 'deploy/winsw/cel-task-tracker-tunnel.xml']) {
      expect(existsSync(join(unpack, p)), p).toBe(true);
    }
    // PE header: the packaged binary is a Windows executable.
    expect(readFileSync(join(unpack, 'pocketbase.exe')).subarray(0, 2).toString()).toBe('MZ');

    // Smoke: same layout and flags as production, with the host-OS binary of the same pinned version.
    const dirs = ['--dir', join(tmp, 'pb_data'), '--hooksDir', join(unpack, 'pb_hooks'),
      '--migrationsDir', join(unpack, 'pb_migrations'), '--publicDir', join(unpack, 'pb_public')];
    execFileSync(hostBinary, ['superuser', 'upsert', 'smoke@test.local', 'smoke-pass-12345', ...dirs], { stdio: 'pipe' });
    const port = await freePort();
    let output = '';
    proc = spawn(hostBinary, ['serve', '--http', `127.0.0.1:${port}`, '--hooksWatch=false', ...dirs], { stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout!.on('data', (d) => (output += d));
    proc.stderr!.on('data', (d) => (output += d));
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 30_000;
    let healthy = false;
    while (Date.now() < deadline && !healthy) {
      if (proc.exitCode !== null) throw new Error(`pocketbase exited early:\n${output}`);
      try { healthy = (await fetch(`${base}/api/health`)).status === 200; } catch { /* not up yet */ }
      if (!healthy) await new Promise((r) => setTimeout(r, 100));
    }
    expect(healthy, output).toBe(true);
    const home = await fetch(`${base}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toBe(readFileSync(join(unpack, 'pb_public', 'index.html'), 'utf8'));
  } finally {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc!.once('exit', r));
      proc.kill('SIGKILL');
      await exited;
    }
    rmSync(tmp, { recursive: true, force: true });
  }
}, 300_000);
