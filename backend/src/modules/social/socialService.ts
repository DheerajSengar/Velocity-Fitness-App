import type { Db } from 'mongodb';
import { ensureSocialCollections } from '../../shared/db/socialCollections.js';
import { CommentService, type CommentView } from '../comments/commentService.js';
import { PostService, type PostView, type ShareInput } from '../posts/postService.js';
import type { CaptureService } from '../territory/captureService.js';
import { TerritoryQuery, type TerritoryView } from '../territory/territoryQuery.js';
import { UserService, type PublicUser } from '../users/userService.js';

export type { CommentView, PostView, PublicUser, ShareInput, TerritoryView };

/**
 * The one entry point the HTTP layer uses. It wires the modules together and forwards calls; the rules live in
 * the modules (users, posts, comments, territory), which only talk to each other through their public classes.
 */
export class SocialService {
  readonly users: UserService;
  readonly posts: PostService;
  readonly comments: CommentService;
  readonly territory: TerritoryQuery;

  constructor(
    private readonly db: Db,
    private readonly captures: CaptureService,
    now: () => Date = () => new Date(),
  ) {
    this.users = new UserService(db, now);
    this.posts = new PostService(db, captures, this.users, now);
    this.comments = new CommentService(db, this.posts, this.users, now);
    this.territory = new TerritoryQuery(db, this.users);
  }

  async ensureIndexes(): Promise<void> {
    await this.captures.ensureIndexes();
    await ensureSocialCollections(this.db);
  }

  // Users and profile
  createUser = (name: string, isDemo = false) => this.users.createUser(name, isDemo);
  signUp = (input: { name: string; email: string; password: string }, upgradeUserId?: string) => this.users.signUp(input, upgradeUserId);
  logIn = (email: string, password: string) => this.users.logIn(email, password);
  emailOf = (id: string) => this.users.emailOf(id);
  getUser = (id: string) => this.users.getUser(id);
  renameUser = (id: string, name: string) => this.users.renameUser(id, name);
  setPhoto = (userId: string, jpeg: Buffer | null) => this.users.setPhoto(userId, jpeg);
  getPhoto = (id: string) => this.users.getPhoto(id);

  // Posts
  share = (userId: string, input: ShareInput) => this.posts.share(userId, input);
  feed = (viewerId: string, opts: { scope: 'all' | 'mine'; limit: number; cursor?: string }) => this.posts.feed(viewerId, opts);
  getPost = (postId: string, viewerId: string) => this.posts.getPost(postId, viewerId);
  editPost = (postId: string, userId: string, change: { title?: string; caption?: string }) => this.posts.editPost(postId, userId, change);
  deletePost = (postId: string, userId: string) => this.posts.deletePost(postId, userId);
  setLike = (postId: string, userId: string, liked: boolean) => this.posts.setLike(postId, userId, liked);

  // Comments
  listComments = (postId: string, viewerId: string) => this.comments.list(postId, viewerId);
  addComment = (postId: string, userId: string, text: string) => this.comments.add(postId, userId, text);
  editComment = (postId: string, commentId: string, userId: string, text: string) => this.comments.edit(postId, commentId, userId, text);
  deleteComment = (postId: string, commentId: string, userId: string) => this.comments.remove(postId, commentId, userId);

  // Territory
  territories = (viewerId: string, box: readonly [number, number, number, number]) => this.territory.inBox(viewerId, box);
}
