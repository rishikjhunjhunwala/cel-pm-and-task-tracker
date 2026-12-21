import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)), 'utf8');

describe('deployment pack', () => {
  it('Caddy keeps the admin panel and the superuser API office-only', () => {
    const caddy = read('deploy/caddy/Caddyfile');
    const block = /@admin_outside \{([\s\S]*?)\}/.exec(caddy)[1];
    const tokens = block.split(/\s+/);
    for (const p of [
      '/_/*',
      '/api/collections/_superusers',
      '/api/collections/_superusers/*',
      '/api/collections/pbc_3142635823',
      '/api/collections/pbc_3142635823/*',
      '/api/backups*',
      '/api/settings*',
      '/api/logs*',
    ]) {
      expect(tokens, `Caddy office-only matcher missing ${p}`).toContain(p);
    }
    expect(block).toContain('not remote_ip <office CIDR>');
    expect(caddy).toContain('respond @admin_outside 403');
  });
  it('the IT runbook asks for PocketBase rate limiting and says why', () => {
    const md = read('deploy/README-IT.md');
    expect(md).toMatch(/Rate limiting/);
    expect(md).toMatch(/\/api\/collections\/_superusers/);
  });
  it('the IIS rule list blocks the superuser collection by name and by id', () => {
    const md = read('deploy/README-IT.md');
    const iis = /\*\*IIS alternative\*\*[^\n]*/.exec(md)[0];
    for (const p of [
      '/api/collections/_superusers',
      '/api/collections/_superusers/*',
      '/api/collections/pbc_3142635823',
      '/api/collections/pbc_3142635823/*',
    ]) {
      expect(iis, `IIS rule list missing ${p}`).toContain('`' + p + '`');
    }
    expect(iis).toMatch(/collection id as well as the name/);
  });

  describe('Cloudflare Tunnel (chosen route)', () => {
    // Minimal reader for the ingress list in deploy/cloudflared/config.yml (no YAML dependency).
    const cfg = read('deploy/cloudflared/config.yml');
    const rules = cfg.split(/^ingress:\s*$/m)[1].split(/^\s*- /m).slice(1).map((chunk) => {
      const rule = {};
      for (const line of chunk.split('\n')) {
        const m = /^\s*(hostname|path|service):\s*(.+?)\s*$/.exec(line);
        if (m) rule[m[1]] = m[2];
      }
      return rule;
    });
    // cloudflared matches `path` as a Go regex, unanchored, against the decoded request path.
    // The (?i) prefix is Go syntax; JS takes it as the i flag. (Checked with cloudflared 2026.12.2
    // `tunnel ingress rule` on the same sample URLs.)
    const toRegExp = (p) => (p.startsWith('(?i)') ? new RegExp(p.slice(4), 'i') : new RegExp(p));
    const route = (host, path) => rules.find((r) =>
      (!r.hostname || r.hostname === host) && (!r.path || toRegExp(r.path).test(decodeURIComponent(path))));
    const HOST = 'tracker.<app domain>';
    const appIndex = rules.findIndex((r) => r.service === 'http://127.0.0.1:8090');

    it('sends the app hostname to PocketBase on 127.0.0.1:8090 and ends with a catch-all 404', () => {
      expect(appIndex).toBeGreaterThan(0);
      expect(rules[appIndex]).toEqual({ hostname: HOST, service: 'http://127.0.0.1:8090' });
      expect(rules[rules.length - 1]).toEqual({ service: 'http_status:404' });
      expect(cfg).toMatch(/^credentials-file: C:\\cel-task-tracker\\cloudflared\\<tunnel id>\.json$/m);
      expect(cfg).toMatch(/^no-autoupdate: true$/m);
    });

    it('every 403 rule comes before the app rule and is anchored', () => {
      const blocks = rules.filter((r) => r.service === 'http_status:403');
      expect(blocks.length).toBeGreaterThanOrEqual(6);
      for (const r of blocks) {
        expect(rules.indexOf(r)).toBeLessThan(appIndex);
        expect(r.path.replace('(?i)', '').startsWith('^'), r.path).toBe(true);
      }
    });

    it.each([
      '/_', '/_/', '/_/#/settings', '//_/',
      '/api/collections/_superusers', '/api/collections/_superusers/auth-with-password',
      '/api/collections/_SUPERUSERS/auth-with-password', '/api/collections/%5Fsuperusers/auth-with-password',
      '/api//collections/_superusers/auth-with-password',
      '/api/collections/pbc_3142635823', '/api/collections/pbc_3142635823/records', '/api/collections/PBC_3142635823',
      '/api/backups', '/api/backups/pb_backup.zip', '/API/Backups', '/api/settings', '/api/settings/test/email',
      '/api/logs', '/api/logs/stats',
    ])('blocks %s with 403', (path) => {
      expect(route(HOST, path)?.service).toBe('http_status:403');
    });

    it.each([
      '/', '/_app.js', '/__x', '/assets/index-abc.js', '/sw.js', '/api/health', '/api/tt/tasks',
      '/api/collections/tasks/records', '/api/collections/users/auth-with-password', '/api/collections/_superusersX/x',
      '/api/files/attachments/abc/photo.jpg',
    ])('lets %s through to the app', (path) => {
      expect(route(HOST, path)?.service).toBe('http://127.0.0.1:8090');
    });

    it('answers other hostnames with 404', () => {
      expect(route('other.example.com', '/')?.service).toBe('http_status:404');
      expect(route('other.example.com', '/_/')?.service).toBe('http_status:404');
    });

    it('runs cloudflared as its own WinSW service with the explicit config path', () => {
      const xml = read('deploy/winsw/cel-task-tracker-tunnel.xml');
      expect(xml).toContain('<id>cel-task-tracker-tunnel</id>');
      expect(xml).toContain('<executable>C:\\cel-task-tracker\\cloudflared\\cloudflared.exe</executable>');
      expect(xml).toContain('<arguments>tunnel --config C:\\cel-task-tracker\\cloudflared\\config.yml run</arguments>');
      expect(xml).toMatch(/<onfailure action="restart"/);
      expect(xml).toMatch(/<log mode="roll-by-size">/);
    });

    it('the runbook sets CF-Connecting-IP as the trusted proxy header and keeps rate limiting', () => {
      const md = read('deploy/README-IT.md');
      expect(md).toMatch(/Trusted IP proxy headers\*\* to `CF-Connecting-IP`/);
      expect(md).toMatch(/### 3A\. Cloudflare Tunnel \(chosen route\)/);
      expect(md).toMatch(/### 3B\. Fallback: Caddy or IIS/);
      expect(md).toMatch(/TCP and UDP port 7844/);
    });
  });
});
