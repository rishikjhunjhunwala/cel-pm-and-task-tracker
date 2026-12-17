import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');

describe('deployment pack', () => {
  it('Caddy keeps the admin panel and the superuser API office-only', () => {
    const caddy = read('deploy/caddy/Caddyfile');
    const block = /@admin_outside \{([\s\S]*?)\}/.exec(caddy)[1];
    for (const p of ['/_/*', '/api/collections/_superusers/*', '/api/backups*', '/api/settings*', '/api/logs*']) {
      expect(block).toContain(p);
    }
    expect(block).toContain('not remote_ip <office CIDR>');
    expect(caddy).toContain('respond @admin_outside 403');
  });
  it('the IT runbook asks for PocketBase rate limiting and says why', () => {
    const md = read('deploy/README-IT.md');
    expect(md).toMatch(/Rate limiting/);
    expect(md).toMatch(/\/api\/collections\/_superusers/);
  });
});
