import type { Post } from './api';

/**
 * Brings a list the user is looking at up to date with the newest page from the server: changed posts are replaced,
 * deleted ones go, and older pages already loaded stay. `fresh` is how many posts are new at the top.
 */
export function mergeFeed(current: readonly Post[], page: { readonly posts: readonly Post[]; readonly nextCursor: string | null }): { posts: Post[]; fresh: number } {
  const known = new Set(current.map((p) => p.id));
  const last = page.posts[page.posts.length - 1];
  const inPage = new Set(page.posts.map((p) => p.id));
  // With no next page the server has told us everything, so anything else has been deleted.
  const older = page.nextCursor && last ? current.filter((p) => p.createdAt <= last.createdAt && !inPage.has(p.id)) : [];
  return { posts: [...page.posts, ...older], fresh: page.posts.filter((p) => !known.has(p.id)).length };
}
