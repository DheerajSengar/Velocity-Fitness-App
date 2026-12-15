import { expect, it } from 'vitest';
import { emailProblem, normalizeEmail, passwordProblem } from './validate';

it('accepts normal emails and explains the rest', () => {
  expect(emailProblem(' Asha.Rao+run@Example.co.in ')).toBeNull();
  expect(normalizeEmail(' Asha@Example.COM ')).toBe('asha@example.com');
  for (const bad of ['', '   ', 'asha', 'asha@', '@example.com', 'asha@example', 'a b@example.com', 'a@b.c']) expect(emailProblem(bad), bad).not.toBeNull();
});

it('asks for a longer password only when creating an account', () => {
  expect(passwordProblem('short', true)).toMatch(/at least 8/);
  expect(passwordProblem('short', false)).toBeNull();
  expect(passwordProblem('', false)).not.toBeNull();
  expect(passwordProblem('x'.repeat(129), false)).not.toBeNull();
  expect(passwordProblem('eight chars!', true)).toBeNull();
});
