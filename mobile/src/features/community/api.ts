import type { GpsPoint } from '@fitness/geo-engine';
import type { ActivityType } from '../tracking/types';

export type LngLat = [number, number];

export interface PublicUser {
  readonly id: string;
  readonly name: string;
  /** Invented sample player. Always labelled. */
  readonly isDemo: boolean;
  readonly photoId?: string | null;
}

export interface Post {
  readonly id: string;
  readonly user: PublicUser;
  readonly activity: ActivityType;
  readonly title: string;
  readonly caption: string;
  readonly startedAt: number;
  readonly createdAt: number;
  readonly distanceM: number;
  readonly durationS: number;
  readonly areaM2: number;
  readonly gainedM2: number;
  readonly takenFromOthersM2: number;
  readonly line: LngLat[];
  readonly rings: LngLat[][];
  /** The author changed the title or caption after sharing. */
  readonly edited: boolean;
  readonly likeCount: number;
  readonly commentCount: number;
  readonly likedByMe: boolean;
  readonly mine: boolean;
}

export interface PostComment {
  readonly id: string;
  readonly user: PublicUser;
  readonly text: string;
  readonly createdAt: number;
  readonly edited: boolean;
  readonly mine: boolean;
}

export interface Territory {
  readonly id: string;
  readonly owner: PublicUser;
  readonly mine: boolean;
  readonly areaM2: number;
  readonly geometry: { readonly type: 'Polygon'; readonly coordinates: LngLat[][] } | { readonly type: 'MultiPolygon'; readonly coordinates: LngLat[][][] };
}

/** [west, south, east, north] */
export type Bounds = readonly [number, number, number, number];

export interface ShareRequest {
  readonly sessionId: string;
  readonly activity: ActivityType;
  readonly title: string;
  readonly caption: string;
  readonly movingS: number;
  readonly hideEnds: boolean;
  /** Needed to date an activity that has no GPS points. */
  readonly startedAt: number;
  readonly points: readonly GpsPoint[];
}

export class SocialError extends Error {
  constructor(
    /** 'OFFLINE' when the server could not be reached, otherwise the server's error code. */
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SocialError';
  }
}

export interface ApiDeps {
  /** Empty when no server is configured. */
  readonly baseUrl: string;
  readonly fetch: typeof fetch;
  readonly getSetting: (key: string) => Promise<string | null>;
  readonly setSetting: (key: string, value: string) => Promise<void>;
  /** The player's current display name. */
  readonly displayName: () => Promise<string>;
  /** Changes whenever the profile photo changes. Empty while the player never set one. */
  readonly photoVersion: () => Promise<string>;
  /** The profile photo as base64 JPEG, or null for none. */
  readonly photoJpeg: () => Promise<string | null>;
  readonly timeoutMs?: number;
}

const TOKEN_KEY = 'account.token';
const SENT_NAME_KEY = 'account.name';
const SENT_PHOTO_KEY = 'account.photoVersion';
const EMAIL_KEY = 'account.email';

/** What the server returns for a sign-up or sign-in. */
interface AuthReply {
  readonly user: PublicUser;
  readonly email: string;
  readonly token: string;
}

export interface AccountInfo {
  readonly user: PublicUser;
  readonly email: string;
}

/** Matches the server's tuple: [lat, lng, ms, accuracy, speed, mocked]. */
export function compactPoint(p: GpsPoint): [number, number, number, number | null, number | null, 0 | 1] {
  const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
  return [round(p.lat, 7), round(p.lng, 7), p.timestamp, p.accuracy === undefined ? null : round(p.accuracy, 1), p.speed === undefined ? null : round(p.speed, 2), p.mocked ? 1 : 0];
}

/** Talks to the backend. Creates a guest account on first use and keeps its display name in step with the profile. */
export class SocialApi {
  private signingIn: Promise<string> | null = null;
  private readonly signedOutListeners = new Set<() => void>();

  constructor(private readonly deps: ApiDeps) {}

  feed(scope: 'all' | 'mine', cursor: string | null): Promise<{ posts: Post[]; nextCursor: string | null }> {
    return this.call('GET', `/posts?scope=${scope}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
  }

  async share(r: ShareRequest): Promise<{ post: Post; created: boolean }> {
    const { status, body } = await this.send('POST', '/posts', { ...r, points: r.points.map(compactPoint) }, 60_000);
    return { post: (body as { post: Post }).post, created: status === 201 };
  }

  async post(id: string): Promise<Post> {
    return (await this.call<{ post: Post }>('GET', `/posts/${id}`)).post;
  }

  async editPost(id: string, change: { title: string; caption: string }): Promise<Post> {
    return (await this.call<{ post: Post }>('PATCH', `/posts/${id}`, change)).post;
  }

  async deletePost(id: string): Promise<void> {
    await this.call('DELETE', `/posts/${id}`);
  }

  setLike(id: string, liked: boolean): Promise<{ likeCount: number; likedByMe: boolean }> {
    return this.call(liked ? 'PUT' : 'DELETE', `/posts/${id}/like`);
  }

  async comments(id: string): Promise<PostComment[]> {
    return (await this.call<{ comments: PostComment[] }>('GET', `/posts/${id}/comments`)).comments;
  }

  async addComment(id: string, text: string): Promise<PostComment> {
    return (await this.call<{ comment: PostComment }>('POST', `/posts/${id}/comments`, { text })).comment;
  }

  async editComment(id: string, commentId: string, text: string): Promise<PostComment> {
    return (await this.call<{ comment: PostComment }>('PATCH', `/posts/${id}/comments/${commentId}`, { text })).comment;
  }

  async deleteComment(id: string, commentId: string): Promise<void> {
    await this.call('DELETE', `/posts/${id}/comments/${commentId}`);
  }

  async territories(b: Bounds): Promise<Territory[]> {
    return (await this.call<{ territories: Territory[] }>('GET', `/territories?bbox=${b.map((n) => n.toFixed(6)).join(',')}`)).territories;
  }

  /** True when this phone is signed in to an account. Older guest accounts have no email, so they count as signed out. */
  async hasSession(): Promise<boolean> {
    return !!(await this.deps.getSetting(TOKEN_KEY)) && !!(await this.deps.getSetting(EMAIL_KEY));
  }

  async email(): Promise<string> {
    return (await this.deps.getSetting(EMAIL_KEY)) ?? '';
  }

  /** Creates an account. A guest account from an older version of the app on this phone is upgraded, keeping its posts. */
  async signUp(input: { name: string; email: string; password: string }): Promise<AccountInfo> {
    const guestToken = (await this.deps.getSetting(TOKEN_KEY)) || null;
    const { body } = await this.raw('POST', '/auth/signup', input, guestToken);
    return this.adopt(body as AuthReply, false);
  }

  async logIn(input: { email: string; password: string }): Promise<AccountInfo> {
    const { body } = await this.raw('POST', '/auth/login', input, null);
    return this.adopt(body as AuthReply, true);
  }

  /** Call after copying the account's photo onto this phone, so it is not uploaded again. */
  async markPhotoSynced(): Promise<void> {
    await this.deps.setSetting(SENT_PHOTO_KEY, await this.deps.photoVersion());
  }

  /** Forgets this phone's sign-in. Posts stay with the account. Tells listeners, so the app can show the sign-in screen. */
  async signOut(): Promise<void> {
    const wasIn = !!(await this.deps.getSetting(TOKEN_KEY));
    for (const key of [TOKEN_KEY, EMAIL_KEY, SENT_NAME_KEY, SENT_PHOTO_KEY]) await this.deps.setSetting(key, '');
    if (wasIn) this.signedOutListeners.forEach((l) => l());
  }

  /** Called when the player signs out, or the server ends their session. Returns the function that stops listening. */
  onSignedOut(listener: () => void): () => void {
    this.signedOutListeners.add(listener);
    return () => void this.signedOutListeners.delete(listener);
  }

  private async adopt(reply: AuthReply, restorePhoto: boolean): Promise<AccountInfo> {
    await this.deps.setSetting(TOKEN_KEY, reply.token);
    await this.deps.setSetting(EMAIL_KEY, reply.email);
    await this.deps.setSetting(SENT_NAME_KEY, reply.user.name);
    // After signing in, this phone's photo is replaced by the account's, so nothing needs sending.
    await this.deps.setSetting(SENT_PHOTO_KEY, restorePhoto ? await this.deps.photoVersion() : '');
    return { user: reply.user, email: reply.email };
  }

  /** Address of a player's photo, or null to show their initials. */
  photoUrl(user: PublicUser): string | null {
    return user.photoId ? `${this.deps.baseUrl}/v1/photos/${user.photoId}` : null;
  }

  /** Sends a changed name or photo now; otherwise they go out with the next request. False if the photo is still unsent. */
  async syncProfile(): Promise<boolean> {
    await this.token();
    return (await this.deps.photoVersion()) === ((await this.deps.getSetting(SENT_PHOTO_KEY)) ?? '');
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await this.send(method, path, body)).body as T;
  }

  private async send(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<{ status: number; body: unknown }> {
    const token = await this.token();
    try {
      return await this.raw(method, path, body, token, timeoutMs);
    } catch (e) {
      if (!(e instanceof SocialError && e.code === 'UNAUTHENTICATED')) throw e;
      // The server does not accept this sign-in any more (expired, or the account is gone): the player must sign in again.
      await this.signOut();
      throw new SocialError('SIGNED_OUT', 'You have been signed out. Please sign in again.');
    }
  }

  /** Shared between simultaneous callers so the first screen load cannot create several accounts. */
  private token(): Promise<string> {
    this.signingIn ??= this.signIn().finally(() => {
      this.signingIn = null;
    });
    return this.signingIn;
  }

  private async signIn(): Promise<string> {
    const name = await this.deps.displayName();
    const existing = await this.deps.getSetting(TOKEN_KEY);
    if (existing) {
      if ((await this.deps.getSetting(SENT_NAME_KEY)) !== name) {
        try {
          await this.raw('PATCH', '/me', { name }, existing);
          await this.deps.setSetting(SENT_NAME_KEY, name);
        } catch (e) {
          if (e instanceof SocialError && e.code === 'OFFLINE') throw e;
          // Anything else: carry on; the request that follows reports its own problem.
        }
      }
      await this.sendPhoto(existing);
      return existing;
    }
    throw new SocialError('SIGNED_OUT', 'Sign in to use the community.');
  }

  /** A photo problem never blocks the feed: it is tried again with the next request, unless the server refused it. */
  private async sendPhoto(token: string): Promise<void> {
    // Read before the photo itself: if it changes in between, the versions differ and it is sent again.
    const version = await this.deps.photoVersion();
    if (version === ((await this.deps.getSetting(SENT_PHOTO_KEY)) ?? '')) return;
    const jpeg = await this.deps.photoJpeg();
    try {
      if (jpeg) await this.raw('PUT', '/me/photo', { jpeg }, token, 30_000);
      else await this.raw('DELETE', '/me/photo', undefined, token);
    } catch (e) {
      if (!(e instanceof SocialError && e.code === 'BAD_REQUEST')) return;
    }
    await this.deps.setSetting(SENT_PHOTO_KEY, version);
  }

  private async raw(method: string, path: string, body: unknown, token: string | null, timeoutMs = this.deps.timeoutMs ?? 15_000): Promise<{ status: number; body: unknown }> {
    if (!this.deps.baseUrl) throw new SocialError('OFFLINE', 'No server is set up for this build.');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      let res: Response;
      let text: string;
      try {
        res = await this.deps.fetch(`${this.deps.baseUrl}/v1${path}`, {
          method,
          headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
          ...(body !== undefined && { body: JSON.stringify(body) }),
          signal: abort.signal,
        });
        text = await res.text();
      } catch {
        throw new SocialError('OFFLINE', 'Could not reach the server. Check your connection and try again.');
      }
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        // A proxy or crash page, not our API: handled below by status, or as a bad reply.
        if (res.ok) throw new SocialError('BAD_REPLY', 'The server sent an unexpected reply.');
      }
      if (!res.ok) {
        const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
        if (res.status === 429) throw new SocialError('RATE_LIMITED', 'Too many requests. Wait a moment and try again.');
        throw new SocialError(error?.code ?? `HTTP_${res.status}`, error?.message ?? 'Something went wrong on the server.');
      }
      return { status: res.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }
}
