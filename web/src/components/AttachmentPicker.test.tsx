import { describe, expect, test } from 'vitest';
import { prepareFile, TOO_LARGE } from './AttachmentPicker';

describe('prepareFile', () => {
  test('refuses a non-image file over 5 MB', async () => {
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'plan.pdf', { type: 'application/pdf' });
    await expect(prepareFile(big)).rejects.toThrow(TOO_LARGE);
  });
  test('accepts a small PDF unchanged', async () => {
    const f = new File(['x'], 'plan.pdf', { type: 'application/pdf' });
    expect(await prepareFile(f)).toBe(f);
  });
});
