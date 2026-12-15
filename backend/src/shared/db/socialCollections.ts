import type { ActivityType } from '@fitness/geo-engine';
import type { Binary, Db } from 'mongodb';

export const SOCIAL_COLLECTIONS = { users: 'users', posts: 'posts', likes: 'post_likes', comments: 'post_comments', photos: 'user_photos' } as const;

export interface UserDoc {
  _id: string;
  name: string;
  /** Invented account created by the seed script. Always labelled in the app. */
  isDemo: boolean;
  /** Lower case. Guest accounts from before sign-in existed have none. */
  email?: string;
  passwordHash?: string;
  /** Current profile photo, if any. */
  photoId?: string;
  createdAt: Date;
}

/** A profile photo. The id is random and changes with every upload, so the address can be cached forever. */
export interface PhotoDoc {
  _id: string;
  userId: string;
  jpeg: Binary;
  createdAt: Date;
}

export interface PostDoc {
  _id: string;
  userId: string;
  /** The recording this post came from. One post per recording. */
  sessionId: string;
  activity: ActivityType;
  title: string;
  caption: string;
  startedAt: Date;
  createdAt: Date;
  /** Set when the author changed the title or caption. */
  editedAt?: Date;
  /** Measured by the server from the uploaded GPS points. */
  distanceM: number;
  durationS: number;
  /** Total area of the loops in this route. */
  areaM2: number;
  /** What the capture actually won: 0 when the route was not eligible. */
  gainedM2: number;
  takenFromOthersM2: number;
  /** Smoothed [lng, lat] line. Empty when the author hid the start and end of a looped route. */
  line: Array<[number, number]>;
  /** Smoothed outlines of the closed loops. */
  rings: Array<Array<[number, number]>>;
}

export interface CommentDoc {
  _id: string;
  postId: string;
  userId: string;
  text: string;
  createdAt: Date;
  editedAt?: Date;
}

export interface LikeDoc {
  _id: string;
  postId: string;
  userId: string;
  createdAt: Date;
}

/** Creates indexes. Safe to call repeatedly. */
export async function ensureSocialCollections(db: Db): Promise<void> {
  await db.collection(SOCIAL_COLLECTIONS.posts).createIndex({ createdAt: -1, _id: -1 });
  await db.collection(SOCIAL_COLLECTIONS.posts).createIndex({ userId: 1, createdAt: -1, _id: -1 });
  await db.collection(SOCIAL_COLLECTIONS.posts).createIndex({ sessionId: 1 }, { unique: true });
  await db.collection(SOCIAL_COLLECTIONS.likes).createIndex({ postId: 1, userId: 1 }, { unique: true });
  await db.collection(SOCIAL_COLLECTIONS.comments).createIndex({ postId: 1, createdAt: 1 });
  await db.collection(SOCIAL_COLLECTIONS.users).createIndex({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });
  await db.collection(SOCIAL_COLLECTIONS.photos).createIndex({ userId: 1 });
}
