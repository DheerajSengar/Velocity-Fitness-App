import { expect, it } from 'vitest';
import { LikeSync } from './likeSync';
import { WriteGuard } from './writeGuard';

it('ends on the last choice with one request at a time', async () => {
  const sent: boolean[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const likes = new LikeSync(async (_id, liked) => {
    sent.push(liked);
    await gate;
    return { likeCount: liked ? 1 : 0, likedByMe: liked };
  });
  const first = likes.set('p', true);
  expect(await likes.set('p', false)).toBeNull();
  expect(await likes.set('p', true)).toBeNull();
  expect(await likes.set('p', false)).toBeNull();
  release();
  expect(await first).toEqual({ likeCount: 0, likedByMe: false });
  expect(sent).toEqual([true, false]);
});

it('can be used again after a failure', async () => {
  let fail = true;
  const likes = new LikeSync(async (_id, liked) => {
    if (fail) throw new Error('offline');
    return { likeCount: 1, likedByMe: liked };
  });
  await expect(likes.set('p', true)).rejects.toThrow('offline');
  fail = false;
  expect(await likes.set('p', true)).toEqual({ likeCount: 1, likedByMe: true });
});

it('drops refreshes that overlap a change', async () => {
  const guard = new WriteGuard();
  const before = guard.begin()!;
  expect(before()).toBe(true);
  let done!: () => void;
  const write = guard.track(new Promise<void>((r) => (done = r)));
  expect(guard.begin()).toBeNull();
  done();
  await write;
  expect(before()).toBe(false);
  expect(guard.begin()!()).toBe(true);
});
