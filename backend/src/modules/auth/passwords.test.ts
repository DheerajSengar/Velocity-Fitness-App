import { expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './passwords.js';

it('accepts only the right password, and never stores it', async () => {
  const stored = await hashPassword('correct horse');
  expect(stored).not.toContain('correct');
  expect(await verifyPassword('correct horse', stored)).toBe(true);
  expect(await verifyPassword('correct horsf', stored)).toBe(false);
  expect(await verifyPassword('', stored)).toBe(false);
  expect(await verifyPassword('x', 'garbage')).toBe(false);
  expect(await hashPassword('correct horse')).not.toBe(stored);
});
