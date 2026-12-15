import { DEFAULT_GAME_RULES, type GpsPoint } from '@fitness/geo-engine';
import express, { Router, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { signUserToken, userIdFromHeader } from '../auth/tokens.js';
import { ApiError } from '../../shared/errors.js';
import type { SocialService } from './socialService.js';

/** Widest map view that can be asked for at once, in degrees (roughly 100 km). */
const MAX_BBOX_DEGREES = 1;

/** Trims, collapses repeated spaces and removes control characters (newlines are kept where allowed). */
const text = (max: number, opts: { multiline?: boolean } = {}) =>
  z
    .string()
    .max(max * 4)
    .transform((s) =>
      (opts.multiline ? s.replace(/[^\P{Cc}\n]/gu, '').replace(/\n{3,}/g, '\n\n') : s.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ')).trim(),
    )
    .refine((s) => s.length <= max, `Must be at most ${max} characters`);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address').max(254, 'Email is too long'));
const signUpSchema = z.object({
  name: text(30).refine((s) => s !== '', 'Name is required'),
  email: emailSchema,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password is too long'),
});
const logInSchema = z.object({ email: emailSchema, password: z.string().min(1, 'Enter your password').max(128) });
const nameSchema = z.object({ name: text(30).refine((s) => s !== '', 'Name is required') });
const commentSchema = z.object({ text: text(500, { multiline: true }).refine((s) => s !== '', 'Comment is empty') });
/** One GPS fix as [lat, lng, epoch ms, accuracy m | null, speed m/s | null, mocked 0 | 1]: a third the size of objects. */
const pointSchema = z.tuple([z.number(), z.number(), z.number(), z.number().nullable(), z.number().nullable(), z.union([z.literal(0), z.literal(1)])]);
const titleSchema = text(60).refine((s) => s !== '', 'Title is required');
const captionSchema = text(500, { multiline: true });
const editPostSchema = z.object({ title: titleSchema, caption: captionSchema }).partial().refine((c) => c.title !== undefined || c.caption !== undefined, 'Nothing to change');
const shareSchema = z.object({
  sessionId: z.string().regex(/^[\w-]{8,64}$/),
  activity: z.enum(['walking', 'running', 'cycling']),
  title: titleSchema,
  caption: captionSchema.default(''),
  movingS: z.number().min(0).max(7 * 86_400),
  hideEnds: z.boolean().default(true),
  /** When the activity began. Used only when there are too few GPS points to tell. */
  startedAt: z.number().int().positive().optional(),
  /** Any number, including none: a very short activity can still be shared (it just claims nothing). */
  points: z.array(pointSchema).max(DEFAULT_GAME_RULES.gps.maxPoints),
});
/** The app sends a 320 px square, normally 20 to 50 kB. */
const MAX_PHOTO_BYTES = 200_000;
const photoSchema = z.object({
  jpeg: z
    .base64()
    .transform((s) => Buffer.from(s, 'base64'))
    .refine((b) => b.length > 4 && b.readUIntBE(0, 3) === 0xffd8ff, 'Must be a JPEG image')
    .refine((b) => b.length <= MAX_PHOTO_BYTES, 'Photo is too large'),
});
const feedSchema = z.object({
  scope: z.enum(['all', 'mine']).default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(15),
  cursor: z.string().max(100).optional(),
});
const bboxSchema = z
  .string()
  .transform((s) => s.split(',').map(Number))
  .pipe(z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85), z.number().min(-180).max(180), z.number().min(-85).max(85)]))
  .refine(([w, s, e, n]) => e > w && n > s && e - w <= MAX_BBOX_DEGREES && n - s <= MAX_BBOX_DEGREES, `bbox must be west,south,east,north and at most ${MAX_BBOX_DEGREES} degree wide`);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0]!;
    throw new ApiError(400, 'BAD_REQUEST', `${issue.path.join('.') || 'request'}: ${issue.message}`);
  }
  return r.data;
}

const userIdOf = (res: Response): string => res.locals.userId as string;

/** Everything under /v1. Mount before the app's global JSON parser: uploads need a larger body limit. */
export function socialRouter(social: SocialService, jwtSecret: string): Router {
  const router = Router();
  const json = express.json({ limit: '64kb' });

  const auth: RequestHandler = async (req, res, next) => {
    const userId = userIdFromHeader(req.headers.authorization, jwtSecret);
    if (!userId || !(await social.getUser(userId))) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again');
    res.locals.userId = userId;
    next();
  };

  const guestLimit = rateLimit({ windowMs: 60 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
  // Guessing passwords: few tries per address, and the same limit for sign-up so it cannot be used to probe emails.
  const credentialLimit = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
  const session = async (res: Response, user: { id: string }, status: number) => {
    res.status(status).json({ user: await social.getUser(user.id), email: await social.emailOf(user.id), token: signUserToken(user.id, jwtSecret) });
  };
  router.post('/auth/signup', credentialLimit, json, async (req, res) => {
    const input = parse(signUpSchema, req.body);
    // A guest account from an older version of the app keeps its posts when its owner signs up.
    await session(res, await social.signUp(input, userIdFromHeader(req.headers.authorization, jwtSecret) ?? undefined), 201);
  });
  router.post('/auth/login', credentialLimit, json, async (req, res) => {
    const { email, password } = parse(logInSchema, req.body);
    await session(res, await social.logIn(email, password), 200);
  });
  router.post('/auth/guest', guestLimit, json, async (req, res) => {
    const user = await social.createUser(parse(nameSchema, req.body).name);
    res.status(201).json({ user, token: signUserToken(user.id, jwtSecret) });
  });

  // Open on purpose: image views cannot sign in. Ids are random and the photo is shown to every player anyway.
  router.get('/photos/:id', async (req, res) => {
    const jpeg = await social.getPhoto(req.params.id);
    if (!jpeg) throw new ApiError(404, 'NOT_FOUND', 'Photo not found');
    res.set('Cache-Control', 'public, max-age=31536000, immutable').type('image/jpeg').send(jpeg);
  });

  router.use(auth);

  router.get('/me', async (_req, res) => {
    res.json({ user: await social.getUser(userIdOf(res)), email: await social.emailOf(userIdOf(res)) });
  });
  router.patch('/me', json, async (req, res) => {
    await social.renameUser(userIdOf(res), parse(nameSchema, req.body).name);
    res.json({ user: await social.getUser(userIdOf(res)) });
  });

  router.put('/me/photo', express.json({ limit: '300kb' }), async (req, res) => {
    await social.setPhoto(userIdOf(res), parse(photoSchema, req.body).jpeg);
    res.json({ user: await social.getUser(userIdOf(res)) });
  });
  router.delete('/me/photo', async (_req, res) => {
    await social.setPhoto(userIdOf(res), null);
    res.json({ user: await social.getUser(userIdOf(res)) });
  });

  router.get('/posts', async (req, res) => {
    res.json(await social.feed(userIdOf(res), parse(feedSchema, req.query)));
  });
  // 20,000 points (the engine's limit, about 5.5 hours at 1 Hz) is close to 1.5 MB in the compact format.
  router.post('/posts', express.json({ limit: '2mb' }), async (req, res) => {
    const body = parse(shareSchema, req.body);
    const points = body.points.map(
      ([lat, lng, timestamp, accuracy, speed, mocked]): GpsPoint => ({
        lat,
        lng,
        timestamp,
        ...(accuracy !== null && { accuracy }),
        ...(speed !== null && { speed }),
        ...(mocked === 1 && { mocked: true }),
      }),
    );
    const { post, created } = await social.share(userIdOf(res), { ...body, points });
    res.status(created ? 201 : 200).json({ post });
  });
  router.get('/posts/:id', async (req, res) => {
    res.json({ post: await social.getPost(req.params.id, userIdOf(res)) });
  });
  router.patch('/posts/:id', json, async (req, res) => {
    const { title, caption } = parse(editPostSchema, req.body);
    res.json({ post: await social.editPost(req.params.id, userIdOf(res), { ...(title !== undefined && { title }), ...(caption !== undefined && { caption }) }) });
  });
  router.delete('/posts/:id', async (req, res) => {
    await social.deletePost(req.params.id, userIdOf(res));
    res.status(204).end();
  });
  router.put('/posts/:id/like', async (req, res) => {
    res.json(await social.setLike(req.params.id, userIdOf(res), true));
  });
  router.delete('/posts/:id/like', async (req, res) => {
    res.json(await social.setLike(req.params.id, userIdOf(res), false));
  });
  router.get('/posts/:id/comments', async (req, res) => {
    res.json({ comments: await social.listComments(req.params.id, userIdOf(res)) });
  });
  router.post('/posts/:id/comments', json, async (req, res) => {
    res.status(201).json({ comment: await social.addComment(req.params.id, userIdOf(res), parse(commentSchema, req.body).text) });
  });
  router.patch('/posts/:id/comments/:commentId', json, async (req, res) => {
    res.json({ comment: await social.editComment(req.params.id, req.params.commentId, userIdOf(res), parse(commentSchema, req.body).text) });
  });
  router.delete('/posts/:id/comments/:commentId', async (req, res) => {
    await social.deleteComment(req.params.id, req.params.commentId, userIdOf(res));
    res.status(204).end();
  });

  router.get('/territories', async (req, res) => {
    res.json({ territories: await social.territories(userIdOf(res), parse(bboxSchema, req.query.bbox)) });
  });

  return router;
}
