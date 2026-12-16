import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import PocketBase from 'pocketbase';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const serverDir = join(root, 'server');
const binary = join(serverDir, process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase');

export interface PbInstance {
  url: string;
  admin: PocketBase;
  stop(): Promise<void>;
}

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

async function waitHealthy(url: string, proc: ChildProcess, log: () => string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`pocketbase exited early:\n${log()}`);
    try {
      if ((await fetch(url + '/api/health')).status === 200) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`pocketbase did not become healthy:\n${log()}`);
}

/**
 * Starts a fresh PocketBase (own temp data dir, free port) with a superuser.
 * Retries with a new port and data dir if the process exits early, never becomes healthy
 * or the superuser cannot sign in (e.g. another process grabbed the port between
 * freePort() and bind). Each failed attempt's log is kept for the final error.
 */
export async function startPb(attempts = 3): Promise<PbInstance> {
  const failures: string[] = [];
  for (let i = 1; i <= attempts; i++) {
    try {
      return await startOnce();
    } catch (err) {
      failures.push(`attempt ${i}: ${(err as Error).message}`);
      console.warn(`[harness] startPb ${failures[failures.length - 1]}`);
    }
  }
  throw new Error(`pocketbase failed to start after ${attempts} attempts:\n${failures.join('\n---\n')}`);
}

async function startOnce(): Promise<PbInstance> {
  if (!existsSync(binary)) throw new Error(`${binary} missing; run "npm run pb:get"`);
  const dataDir = mkdtempSync(join(tmpdir(), 'cel-pb-'));
  const dirs = [
    '--dir', dataDir,
    '--hooksDir', join(serverDir, 'pb_hooks'),
    '--migrationsDir', join(serverDir, 'pb_migrations'),
  ];
  const email = 'admin@test.local';
  const password = randomBytes(12).toString('hex');
  let proc: ChildProcess | undefined;
  try {
    execFileSync(binary, ['superuser', 'upsert', email, password, ...dirs], { stdio: 'pipe' });
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    let output = '';
    // --hooksWatch=false: PocketBase otherwise restarts itself whenever a pb_hooks file
    // changes (editing, git checkout/stash), dropping connections mid-run so every test in
    // the file fails or is skipped; this was the intermittent "15 skipped" flake.
    proc = spawn(binary, ['serve', '--http', `127.0.0.1:${port}`, '--hooksWatch=false', ...dirs], {
      stdio: ['ignore', 'pipe', 'pipe'],
      // TT_TEST_CLOCK lets tests pin "today" with the X-TT-Today header; never set in production.
      env: { ...process.env, TT_TEST_CLOCK: '1' },
    });
    proc.stdout!.on('data', (d) => (output += d));
    proc.stderr!.on('data', (d) => (output += d));
    await waitHealthy(url, proc, () => output);

    const admin = new PocketBase(url);
    admin.autoCancellation(false);
    try {
      await admin.collection('_superusers').authWithPassword(email, password);
    } catch (err) {
      throw new Error(`superuser sign-in failed (${(err as Error).message}):\n${output}`);
    }

    const started = proc;
    return {
      url,
      admin,
      async stop() {
        if (started.exitCode === null) {
          const exited = new Promise((r) => started.once('exit', r));
          started.kill('SIGKILL');
          await exited;
        }
        rmSync(dataDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    proc?.kill('SIGKILL');
    rmSync(dataDir, { recursive: true, force: true });
    throw err;
  }
}
