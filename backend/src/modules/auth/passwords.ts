import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_BYTES = 64;
const FORMAT = 'scrypt1';

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, KEY_BYTES, (e, key) => (e ? reject(e) : resolve(key))));

/** Slow, salted hash for storing a password. The result carries its own salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${FORMAT}$${salt.toString('hex')}$${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [format, salt, key] = stored.split('$');
  if (format !== FORMAT || !salt || !key) return false;
  const expected = Buffer.from(key, 'hex');
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

let decoy: Promise<string> | null = null;
/** Spend the same time as a real check, so a wrong email cannot be told apart from a wrong password by speed. */
export async function wasteTime(password: string): Promise<void> {
  decoy ??= hashPassword('decoy');
  await verifyPassword(password, await decoy);
}
