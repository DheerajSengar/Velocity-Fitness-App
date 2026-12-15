import { expect, it } from 'vitest';
import type { Post } from './api';
import { mergeFeed } from './liveFeed';

const post = (id: number, over: Partial<Post> = {}) => ({ id: String(id), createdAt: id, likeCount: 0, ...over }) as Post;
const ids = (l: readonly Post[]) => l.map((p) => p.id);

it('adds new posts, updates changed ones, drops deleted ones and keeps older pages', () => {
  const current = [post(9), post(8), post(7), post(3), post(2)];
  const r = mergeFeed(current, { posts: [post(10), post(9, { likeCount: 4 }), post(7)], nextCursor: 'c' });
  expect(ids(r.posts)).toEqual(['10', '9', '7', '3', '2']);
  expect(r.posts[1]!.likeCount).toBe(4);
  expect(r.fresh).toBe(1);
});

it('treats a page without a successor as the whole feed', () => {
  expect(ids(mergeFeed([post(2), post(1)], { posts: [post(2)], nextCursor: null }).posts)).toEqual(['2']);
  expect(mergeFeed([post(2)], { posts: [], nextCursor: null })).toEqual({ posts: [], fresh: 0 });
});
