import jwt from 'jsonwebtoken';

/** Guest accounts have no password to log back in with, so the token is long-lived. */
const TOKEN_TTL = '365d';

export function signUserToken(userId: string, secret: string): string {
  return jwt.sign({}, secret, { subject: userId, algorithm: 'HS256', expiresIn: TOKEN_TTL });
}

/** Returns the user id from a valid `Authorization: Bearer` header, or null. */
export function userIdFromHeader(header: string | undefined, secret: string): string | null {
  const token = header?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    return typeof payload === 'object' && typeof payload.sub === 'string' && payload.sub !== '' ? payload.sub : null;
  } catch {
    return null;
  }
}
