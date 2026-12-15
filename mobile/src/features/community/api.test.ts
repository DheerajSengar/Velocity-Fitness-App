import { describe, expect, it } from 'vitest';
import { SocialApi, compactPoint } from './api';

type Handler = (method: string, path: string, init: { body: unknown; token: string | null }) => { status: number; body?: unknown } | Promise<never>;

const SIGNED_IN = { 'account.token': 't0', 'account.email': 'asha@example.com', 'account.name': 'Asha' };

function setup(handler: Handler, stored: Record<string, string> = { ...SIGNED_IN }, baseUrl = 'http://api') {
  const calls: string[] = [];
  let name = 'Asha';
  let photo: { version: string; jpeg: string | null } = { version: '', jpeg: null };
  const api = new SocialApi({
    baseUrl,
    fetch: (async (url: string, init: RequestInit) => {
      const path = url.replace('http://api/v1', '');
      calls.push(`${init.method} ${path}`);
      const auth = (init.headers as Record<string, string>).Authorization;
      const r = await handler(init.method!, path, { body: init.body ? JSON.parse(init.body as string) : undefined, token: auth ? auth.slice(7) : null });
      return new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status });
    }) as typeof fetch,
    getSetting: async (k) => stored[k] || null,
    setSetting: async (k, v) => void (stored[k] = v),
    displayName: async () => name,
    photoVersion: async () => photo.version,
    photoJpeg: async () => photo.jpeg,
  });
  return { api, calls, stored, rename: (n: string) => void (name = n), setPhoto: (version: string, jpeg: string | null) => void (photo = { version, jpeg }) };
}

const empty = { status: 200, body: { posts: [], nextCursor: null } };
const user = { id: 'u1', name: 'Asha Rao', isDemo: false, photoId: null };
const accepted = { status: 200, body: { token: 't1', email: 'asha@example.com', user } };
const unauthenticated = { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'Sign in again' } } };

describe('SocialApi sessions', () => {
  it('uses the saved sign-in for every screen at once, without any extra requests', async () => {
    const { api, calls } = setup(() => empty);
    await Promise.all([api.feed('all', null), api.feed('mine', null)]);
    await api.feed('all', 'a_b');
    expect(calls).toEqual(['GET /posts?scope=all', 'GET /posts?scope=mine', 'GET /posts?scope=all&cursor=a_b']);
  });

  it('refuses to talk to the server when nobody is signed in', async () => {
    const { api, calls } = setup(() => empty, {});
    await expect(api.feed('all', null)).rejects.toMatchObject({ code: 'SIGNED_OUT' });
    expect(calls).toEqual([]);
    expect(await api.hasSession()).toBe(false);
  });

  it('treats a guest account from an older version, with no email, as signed out', async () => {
    const { api } = setup(() => empty, { 'account.token': 'guest' });
    expect(await api.hasSession()).toBe(false);
    expect(await setup(() => empty).api.hasSession()).toBe(true);
  });

  it('stores the account on sign-in and copes with wrong details', async () => {
    const ok = setup((_m, p) => (p === '/auth/login' ? accepted : empty), {});
    expect(await ok.api.logIn({ email: 'asha@example.com', password: 'pw' })).toEqual({ user, email: 'asha@example.com' });
    ok.rename('Asha Rao'); // the app copies the account's name onto the phone right after signing in
    expect(await ok.api.hasSession()).toBe(true);
    expect(await ok.api.email()).toBe('asha@example.com');
    await expect(ok.api.feed('all', null)).resolves.toEqual(empty.body);
    expect(ok.calls).toEqual(['POST /auth/login', 'GET /posts?scope=all']);

    const bad = setup(() => ({ status: 401, body: { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password.' } } }), {});
    await expect(bad.api.logIn({ email: 'a@b.co', password: 'x' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Wrong email or password.' });
    expect(await bad.api.hasSession()).toBe(false);
  });

  it('sends the old guest sign-in along with a sign-up so its posts are kept', async () => {
    let seen: string | null = 'unset';
    const { api, stored } = setup(
      (_m, p, { token }) => {
        seen = token;
        return p === '/auth/signup' ? { status: 201, body: accepted.body } : empty;
      },
      { 'account.token': 'guest' },
    );
    await api.signUp({ name: 'Asha', email: 'asha@example.com', password: 'longenough' });
    expect(seen).toBe('guest');
    expect(stored['account.token']).toBe('t1');
    expect(await api.hasSession()).toBe(true);
  });

  it('signs out once, tells listeners, and forgets the account', async () => {
    const { api, stored, calls } = setup(() => empty);
    let heard = 0;
    const stop = api.onSignedOut(() => heard++);
    await api.signOut();
    await api.signOut();
    expect(heard).toBe(1);
    expect(await api.hasSession()).toBe(false);
    expect(stored['account.token']).toBe('');
    await expect(api.feed('all', null)).rejects.toMatchObject({ code: 'SIGNED_OUT' });
    expect(calls).toEqual([]);
    stop();
  });

  it('signs the player out, once, when the server stops accepting the sign-in', async () => {
    const { api } = setup(() => unauthenticated);
    let heard = 0;
    api.onSignedOut(() => heard++);
    await expect(api.feed('all', null)).rejects.toMatchObject({ code: 'SIGNED_OUT' });
    await expect(api.feed('all', null)).rejects.toMatchObject({ code: 'SIGNED_OUT' });
    expect(heard).toBe(1);
  });
});

describe('SocialApi requests', () => {
  it('tells the server about a changed name once', async () => {
    const { api, calls, rename } = setup(() => empty);
    await api.feed('all', null);
    rename('Asha Rao');
    await api.feed('all', null);
    await api.feed('all', null);
    expect(calls.filter((c) => c === 'PATCH /me')).toHaveLength(1);
  });

  it('uploads a new photo once, removes it once, and never blocks the feed on a failed upload', async () => {
    let down = true;
    const { api, calls, setPhoto } = setup((_m, p) => (p === '/me/photo' && down ? { status: 500, body: {} } : empty));
    const photoCalls = () => calls.filter((c) => c.endsWith('/me/photo'));
    expect(await api.syncProfile()).toBe(true);
    expect(photoCalls()).toEqual([]);
    setPhoto('1', 'AAAA');
    await expect(api.feed('all', null)).resolves.toEqual(empty.body);
    expect(await api.syncProfile()).toBe(false);
    down = false;
    expect(await api.syncProfile()).toBe(true);
    await api.feed('all', null);
    expect(photoCalls()).toEqual(['PUT /me/photo', 'PUT /me/photo', 'PUT /me/photo']);
    setPhoto('2', null);
    await api.syncProfile();
    await api.syncProfile();
    expect(photoCalls().slice(3)).toEqual(['DELETE /me/photo']);
  });

  it('does not upload the photo it just copied from the account', async () => {
    const { api, calls, setPhoto } = setup((_m, p) => (p === '/auth/login' ? accepted : empty), {});
    await api.logIn({ email: 'asha@example.com', password: 'pw' });
    setPhoto('9', 'AAAA');
    await api.markPhotoSynced();
    await api.feed('all', null);
    expect(calls.filter((c) => c.endsWith('/me/photo'))).toEqual([]);
  });

  it('reports being offline, a missing server, and server messages distinctly', async () => {
    await expect(setup(() => Promise.reject(new TypeError('network'))).api.feed('all', null)).rejects.toMatchObject({ code: 'OFFLINE' });
    await expect(setup(() => empty, { ...SIGNED_IN }, '').api.feed('all', null)).rejects.toMatchObject({ code: 'OFFLINE', message: /No server/ });
    const refused = setup(() => ({ status: 422, body: { error: { code: 'ROUTE_REJECTED', message: 'Too fast' } } }));
    await expect(refused.api.setLike('p', true)).rejects.toMatchObject({ code: 'ROUTE_REJECTED', message: 'Too fast' });
  });

  it('handles empty replies and says whether a share was new', async () => {
    const { api } = setup((m) => (m === 'DELETE' ? { status: 204 } : { status: 200, body: { post: { id: 'p' } } }));
    await expect(api.deletePost('p')).resolves.toBeUndefined();
    const r = await api.share({ sessionId: 's', activity: 'walking', title: 't', caption: '', movingS: 1, hideEnds: true, startedAt: 1, points: [] });
    expect(r).toEqual({ post: { id: 'p' }, created: false });
  });
});

it('compacts points without losing anything the server judges', () => {
  expect(compactPoint({ lat: 28.61391234567, lng: 77.2, timestamp: 5, accuracy: 4.26, speed: 1.234, mocked: true })).toEqual([28.6139123, 77.2, 5, 4.3, 1.23, 1]);
  expect(compactPoint({ lat: 1, lng: 2, timestamp: 3 })).toEqual([1, 2, 3, null, null, 0]);
});
