export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

export const normalizeEmail = (s: string): string => s.trim().toLowerCase();

/** A reason to show under the field, or null when the email looks right. The server has the last word. */
export function emailProblem(raw: string): string | null {
  const email = normalizeEmail(raw);
  if (email === '') return 'Enter your email address';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'Enter a valid email address';
  return null;
}

export function passwordProblem(password: string, creating: boolean): string | null {
  if (password === '') return 'Enter your password';
  if (creating && password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters`;
  if (password.length > MAX_PASSWORD) return 'Password is too long';
  return null;
}
