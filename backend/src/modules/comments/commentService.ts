import { randomUUID } from 'node:crypto';
import type { Collection, Db } from 'mongodb';
import { SOCIAL_COLLECTIONS, type CommentDoc } from '../../shared/db/socialCollections.js';
import { ApiError } from '../../shared/errors.js';
import type { PostService } from '../posts/postService.js';
import { userOr, type PublicUser, type UserService } from '../users/userService.js';

export interface CommentView {
  id: string;
  user: PublicUser;
  text: string;
  createdAt: number;
  edited: boolean;
  mine: boolean;
}

const MAX_COMMENTS = 200;

/** Comments on posts. */
export class CommentService {
  private readonly comments: Collection<CommentDoc>;

  constructor(
    db: Db,
    private readonly posts: PostService,
    private readonly users: UserService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.comments = db.collection(SOCIAL_COLLECTIONS.comments);
  }

  /** The most recent comments, oldest first. */
  async list(postId: string, viewerId: string): Promise<CommentView[]> {
    await this.posts.requirePost(postId);
    const rows = (await this.comments.find({ postId }).sort({ createdAt: -1 }).limit(MAX_COMMENTS).toArray()).reverse();
    const users = await this.users.publicUsers(rows.map((c) => c.userId));
    return rows.map((c) => ({ id: c._id, user: userOr(users, c.userId), text: c.text, createdAt: c.createdAt.getTime(), edited: !!c.editedAt, mine: c.userId === viewerId }));
  }

  async add(postId: string, userId: string, text: string): Promise<CommentView> {
    await this.posts.requirePost(postId);
    const doc: CommentDoc = { _id: randomUUID(), postId, userId, text, createdAt: this.now() };
    await this.comments.insertOne(doc);
    return { id: doc._id, user: userOr(await this.users.publicUsers([userId]), userId), text, createdAt: doc.createdAt.getTime(), edited: false, mine: true };
  }

  async edit(postId: string, commentId: string, userId: string, text: string): Promise<CommentView> {
    const doc = await this.comments.findOneAndUpdate({ _id: commentId, postId, userId }, { $set: { text, editedAt: this.now() } }, { returnDocument: 'after' });
    if (!doc) throw new ApiError(404, 'NOT_FOUND', 'Comment not found');
    return { id: doc._id, user: userOr(await this.users.publicUsers([userId]), userId), text: doc.text, createdAt: doc.createdAt.getTime(), edited: true, mine: true };
  }

  /** For the comment's author, and for the post's author so they decide what stays under their post. */
  async remove(postId: string, commentId: string, userId: string): Promise<void> {
    const post = await this.posts.requirePost(postId);
    const { deletedCount } = await this.comments.deleteOne({ _id: commentId, postId, ...(post.userId !== userId && { userId }) });
    if (deletedCount === 0) throw new ApiError(404, 'NOT_FOUND', 'Comment not found');
  }
}
