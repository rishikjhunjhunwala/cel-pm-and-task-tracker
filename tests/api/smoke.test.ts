import { afterAll, beforeAll, expect, test } from 'vitest';
import { startPb } from './harness';

let pb: Awaited<ReturnType<typeof startPb>>;
beforeAll(async () => {
  pb = await startPb();
});
afterAll(async () => {
  await pb?.stop();
});

test('health responds', async () => {
  const res = await fetch(pb.url + '/api/health');
  expect(res.status).toBe(200);
});

test('admin client is authenticated as superuser', async () => {
  expect(pb.admin.authStore.isSuperuser).toBe(true);
  const list = await pb.admin.collections.getFullList();
  expect(Array.isArray(list)).toBe(true);
});
