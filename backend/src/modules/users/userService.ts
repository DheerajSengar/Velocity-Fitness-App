import { randomUUID } from 'node:crypto';
import { Binary, MongoServerError, type Collection, type Db } from 'mongodb';
import { SOCIAL_COLLECTIONS, type PhotoDoc, type UserDoc } from '../../shared/db/socialCollections.js';
import { ApiError } from '../../shared/errors.js';
import { hashPassword, verifyPassword, wasteTime } from '../auth/passwords.js';

export interface PublicUser {
  id: string;
  name: string;
  isDemo: boolean;
  /** Served at /v1/photos/:id. */
  photoId: string | null;
}

const MISSING_USER: Omit<PublicUser, 'id'> = { name: 'Former player', isDemo: false, photoId: null };

/** The user shown for an id that no longer exists. */
export function userOr(users: ReadonlyMap<string, PublicUser>, id: string): PublicUser {
  return users.get(id) ?? { id, ...MISSING_USER };
}

/** Accounts, sign-in and profile photos. Other modules ask it who a user id is; none of them read the users collection. */
export class UserService {
  private readonly users: Collection<UserDoc>;
  private readonly photos: Collection<PhotoDoc>;

  constructor(db: Db, private readonly now: () => Date = () => new Date()) {
    this.users = db.collection(SOCIAL_COLLECTIONS.users);
    this.photos = db.collection(SOCIAL_COLLECTIONS.photos);
  }

  async createUser(name: string, isDemo = false): Promise<PublicUser> {
    const user: UserDoc = { _id: randomUUID(), name, isDemo, createdAt: this.now() };
    await this.users.insertOne(user);
    return { id: user._id, name, isDemo, photoId: null };
  }

  /**
   * Creates an account with an email and password. With `upgradeUserId` (an older guest account on the same phone)
   * that account gets the email and password instead, so its posts and territory stay with the player.
   */
  async signUp(input: { name: string; email: string; password: string }, upgradeUserId?: string): Promise<PublicUser> {
    const { name, email } = input;
    const passwordHash = await hashPassword(input.password);
    try {
      if (upgradeUserId) {
        const upgraded = await this.users.updateOne({ _id: upgradeUserId, email: { $exists: false } }, { $set: { name, email, passwordHash } });
        if (upgraded.matchedCount === 1) return (await this.getUser(upgradeUserId))!;
      }
      const user: UserDoc = { _id: randomUUID(), name, isDemo: false, email, passwordHash, createdAt: this.now() };
      await this.users.insertOne(user);
      return { id: user._id, name, isDemo: false, photoId: null };
    } catch (e) {
      if (e instanceof MongoServerError && e.code === 11000) throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Try signing in.');
      throw e;
    }
  }

  async logIn(email: string, password: string): Promise<PublicUser> {
    const user = await this.users.findOne({ email });
    if (!user?.passwordHash) {
      await wasteTime(password);
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.');
    }
    if (!(await verifyPassword(password, user.passwordHash))) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.');
    return (await this.getUser(user._id))!;
  }

  /** Only ever shown to the account's owner. */
  async emailOf(id: string): Promise<string | null> {
    return (await this.users.findOne({ _id: id }, { projection: { email: 1 } }))?.email ?? null;
  }

  async getUser(id: string): Promise<PublicUser | null> {
    return (await this.publicUsers([id])).get(id) ?? null;
  }

  async renameUser(id: string, name: string): Promise<void> {
    await this.users.updateOne({ _id: id }, { $set: { name } });
  }

  /** Replaces the profile photo, or removes it when `jpeg` is null. Older photos of this user are deleted. */
  async setPhoto(userId: string, jpeg: Buffer | null): Promise<void> {
    const photoId = jpeg ? randomUUID() : null;
    if (jpeg && photoId) await this.photos.insertOne({ _id: photoId, userId, jpeg: new Binary(jpeg), createdAt: this.now() });
    const before = await this.users.findOneAndUpdate({ _id: userId }, photoId ? { $set: { photoId } } : { $unset: { photoId: '' } });
    if (before?.photoId) await this.photos.deleteOne({ _id: before.photoId });
  }

  async getPhoto(id: string): Promise<Buffer | null> {
    const doc = await this.photos.findOne({ _id: id });
    return doc ? Buffer.from(doc.jpeg.buffer) : null;
  }

  /** The public face of each id (missing ids are simply absent from the map; see `userOr`). */
  async publicUsers(ids: readonly string[]): Promise<Map<string, PublicUser>> {
    const rows = await this.users.find({ _id: { $in: [...new Set(ids)] } }).toArray();
    return new Map(rows.map((u) => [u._id, { id: u._id, name: u.name, isDemo: u.isDemo, photoId: u.photoId ?? null }]));
  }
}
