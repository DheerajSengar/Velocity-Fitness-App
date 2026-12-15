import { randomUUID } from 'node:crypto';
import { analyzeRoute, type ActivityType, type GpsPoint } from '@fitness/geo-engine';
import { MongoServerError, type Collection, type Db, type Filter } from 'mongodb';
import { SOCIAL_COLLECTIONS, type CommentDoc, type LikeDoc, type PostDoc } from '../../shared/db/socialCollections.js';
import { ApiError } from '../../shared/errors.js';
import type { CaptureService } from '../territory/captureService.js';
import { CaptureError } from '../territory/lockCells.js';
import { userOr, type PublicUser, type UserService } from '../users/userService.js';
import { publicShapes } from './shareGeometry.js';

export interface PostView extends Omit<PostDoc, '_id' | 'userId' | 'sessionId' | 'startedAt' | 'createdAt' | 'editedAt'> {
  id: string;
  user: PublicUser;
  startedAt: number;
  createdAt: number;
  edited: boolean;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  mine: boolean;
}

export interface ShareInput {
  sessionId: string;
  activity: ActivityType;
  title: string;
  caption: string;
  /** Moving time reported by the phone (it knows about pauses). Capped by the time the GPS points span. */
  movingS: number;
  hideEnds: boolean;
  /** When it began, as the phone saw it. Only used when there are no GPS points to read the time from. */
  startedAt?: number;
  points: readonly GpsPoint[];
}

/** At this many recorded points, losing nearly all of them is suspicious rather than just a short activity. */
const MANY_POINTS = 10;

/** Posts, their likes, and publishing a finished recording (which is also what claims territory). */
export class PostService {
  private readonly posts: Collection<PostDoc>;
  private readonly likes: Collection<LikeDoc>;

  constructor(
    private readonly db: Db,
    private readonly captures: CaptureService,
    private readonly users: UserService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.posts = db.collection(SOCIAL_COLLECTIONS.posts);
    this.likes = db.collection(SOCIAL_COLLECTIONS.likes);
  }

  /**
   * Publishes a finished recording and claims its territory. The route is measured and judged here from the raw
   * points; nothing the phone calculated is trusted. Safe to retry: one recording gives one post and one capture.
   */
  async share(userId: string, input: ShareInput): Promise<{ post: PostView; created: boolean }> {
    const existing = await this.posts.findOne({ sessionId: input.sessionId });
    if (existing) return { post: await this.replay(existing, userId), created: false };

    const analysis = analyzeRoute(input.points, input.activity);
    const { status, reasons, stats, points } = analysis.validation;
    // Short or tiny activities are welcome: they are posted, they just cannot claim land. Only cheating is refused.
    if (status === 'invalid' || status === 'suspicious') {
      throw new ApiError(422, 'ROUTE_REJECTED', reasons.find((r) => r.severity !== 'info')?.message ?? 'This route could not be accepted.');
    }

    // A real recording with plenty of points but almost none usable is what a faked route looks like (the engine throws
    // away points that imply impossible movement). Only a recording that was always tiny or empty is let through.
    if (input.points.length >= MANY_POINTS && points.length < 2) {
      throw new ApiError(422, 'ROUTE_REJECTED', 'Most of the GPS points in this activity were unusable, so it cannot be shared.');
    }

    let gainedM2 = 0;
    let takenFromOthersM2 = 0;
    try {
      const capture = analysis.eligibleForCapture ? await this.captures.capture({ userId, sessionId: input.sessionId, activity: input.activity, analysis }) : null;
      if (capture && capture.outcome !== 'ineligible') {
        gainedM2 = capture.totals.areaGainedM2;
        takenFromOthersM2 = capture.totals.capturedFromEnemiesM2;
      }
    } catch (e) {
      if (e instanceof CaptureError && e.code === 'SESSION_BELONGS_TO_ANOTHER_USER') throw new ApiError(409, 'ALREADY_SHARED', 'This activity was already shared by someone else.');
      if (e instanceof CaptureError && e.code === 'AREA_TOO_LARGE') throw new ApiError(422, 'AREA_TOO_LARGE', 'This route covers too large an area to claim.');
      throw e;
    }

    const post: PostDoc = {
      _id: randomUUID(),
      userId,
      sessionId: input.sessionId,
      activity: input.activity,
      title: input.title,
      caption: input.caption,
      startedAt: new Date(points[0]?.timestamp ?? this.plausibleStart(input.startedAt)),
      createdAt: this.now(),
      distanceM: stats.distanceM,
      // With fewer than two points there is no GPS time to check against, so the phone's moving time stands (up to a day).
      durationS: Math.round(points.length < 2 ? Math.min(input.movingS, 86_400) : Math.min(input.movingS, stats.durationS + 60)),
      areaM2: analysis.loopDetection.loops.reduce((sum, l) => sum + l.areaM2, 0),
      gainedM2,
      takenFromOthersM2,
      ...publicShapes(analysis, input.hideEnds),
    };
    try {
      await this.posts.insertOne(post);
    } catch (e) {
      if (!(e instanceof MongoServerError && e.code === 11000)) throw e;
      // The same recording was submitted twice at once; the other request won.
      const winner = await this.posts.findOne({ sessionId: input.sessionId });
      if (!winner) throw e;
      return { post: await this.replay(winner, userId), created: false };
    }
    return { post: (await this.toViews([post], userId))[0]!, created: true };
  }

  /** The phone's start time if it is believable (within the last month, not in the future), otherwise now. */
  private plausibleStart(startedAt: number | undefined): number {
    const now = this.now().getTime();
    return startedAt !== undefined && startedAt <= now + 60_000 && startedAt >= now - 30 * 86_400_000 ? startedAt : now;
  }

  private async replay(post: PostDoc, userId: string): Promise<PostView> {
    if (post.userId !== userId) throw new ApiError(409, 'ALREADY_SHARED', 'This activity was already shared by someone else.');
    return (await this.toViews([post], userId))[0]!;
  }

  /** Newest first. `cursor` is the opaque value returned with the previous page. */
  async feed(viewerId: string, opts: { scope: 'all' | 'mine'; limit: number; cursor?: string }): Promise<{ posts: PostView[]; nextCursor: string | null }> {
    const filter: Filter<PostDoc> = opts.scope === 'mine' ? { userId: viewerId } : {};
    if (opts.cursor) {
      const [, ms, id] = /^(\d{1,15})_([\w-]{1,64})$/.exec(opts.cursor) ?? [];
      if (!ms || !id) throw new ApiError(400, 'BAD_REQUEST', 'Invalid cursor');
      const at = new Date(Number(ms));
      filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }];
    }
    const rows = await this.posts.find(filter).sort({ createdAt: -1, _id: -1 }).limit(opts.limit + 1).toArray();
    const page = rows.slice(0, opts.limit);
    const last = page[page.length - 1];
    return {
      posts: await this.toViews(page, viewerId),
      nextCursor: rows.length > opts.limit && last ? `${last.createdAt.getTime()}_${last._id}` : null,
    };
  }

  async getPost(postId: string, viewerId: string): Promise<PostView> {
    return (await this.toViews([await this.requirePost(postId)], viewerId))[0]!;
  }

  /** Changes the words of the author's own post. The route and its measurements cannot be edited. */
  async editPost(postId: string, userId: string, change: { title?: string; caption?: string }): Promise<PostView> {
    const post = await this.requirePost(postId);
    if (post.userId !== userId) throw new ApiError(403, 'FORBIDDEN', 'You can only edit your own posts.');
    await this.posts.updateOne({ _id: postId }, { $set: { ...change, editedAt: this.now() } });
    return this.getPost(postId, userId);
  }

  /** Removes the author's own post with its comments and likes. Territory already won is kept. */
  async deletePost(postId: string, userId: string): Promise<void> {
    const post = await this.requirePost(postId);
    if (post.userId !== userId) throw new ApiError(403, 'FORBIDDEN', 'You can only delete your own posts.');
    await this.posts.deleteOne({ _id: postId });
    await Promise.all([
      this.db.collection<CommentDoc>(SOCIAL_COLLECTIONS.comments).deleteMany({ postId }),
      this.likes.deleteMany({ postId }),
    ]);
  }

  async setLike(postId: string, userId: string, liked: boolean): Promise<{ likeCount: number; likedByMe: boolean }> {
    await this.requirePost(postId);
    const _id = `${postId}:${userId}`;
    if (liked) await this.likes.updateOne({ _id }, { $setOnInsert: { postId, userId, createdAt: this.now() } }, { upsert: true });
    else await this.likes.deleteOne({ _id });
    return { likeCount: await this.likes.countDocuments({ postId }), likedByMe: liked };
  }

  /** The post, or a 404. Also used by the comments module to check that a post exists. */
  async requirePost(postId: string): Promise<PostDoc> {
    const post = await this.posts.findOne({ _id: postId });
    if (!post) throw new ApiError(404, 'NOT_FOUND', 'Post not found');
    return post;
  }

  private async toViews(posts: readonly PostDoc[], viewerId: string): Promise<PostView[]> {
    const ids = posts.map((p) => p._id);
    const countBy = async (collection: string) => {
      const rows = await this.db
        .collection(collection)
        .aggregate<{ _id: string; n: number }>([{ $match: { postId: { $in: ids } } }, { $group: { _id: '$postId', n: { $sum: 1 } } }])
        .toArray();
      return new Map(rows.map((r) => [r._id, r.n]));
    };
    const [users, likeCounts, commentCounts, mine] = await Promise.all([
      this.users.publicUsers(posts.map((p) => p.userId)),
      countBy(SOCIAL_COLLECTIONS.likes),
      countBy(SOCIAL_COLLECTIONS.comments),
      this.likes.find({ postId: { $in: ids }, userId: viewerId }).toArray(),
    ]);
    const liked = new Set(mine.map((l) => l.postId));
    return posts.map(({ _id, userId, sessionId: _sessionId, startedAt, createdAt, editedAt, ...rest }) => ({
      ...rest,
      id: _id,
      user: userOr(users, userId),
      startedAt: startedAt.getTime(),
      createdAt: createdAt.getTime(),
      edited: !!editedAt,
      likeCount: likeCounts.get(_id) ?? 0,
      commentCount: commentCounts.get(_id) ?? 0,
      likedByMe: liked.has(_id),
      mine: userId === viewerId,
    }));
  }
}
