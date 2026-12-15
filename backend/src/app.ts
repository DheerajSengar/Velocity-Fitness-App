import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { ApiError } from './shared/errors.js';
import { socialRouter } from './modules/social/routes.js';
import type { SocialService } from './modules/social/socialService.js';

export interface AppDeps {
  readonly social: SocialService;
  readonly jwtSecret: string;
}

/** Builds the Express app. No I/O at construction time, so tests can use it directly. Without `deps` only /health is served. */
export function createApp(deps?: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));
  if (deps) app.use('/v1', socialRouter(deps.social, deps.jwtSecret));
  // Routes that need larger bodies (GPS uploads under /v1) set their own limit before this one.
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  // Safe error responses: never leak stack traces or internals.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const status = (err as { status?: number }).status;
    if (status === 400 || status === 413) {
      res.status(status).json({ error: { code: 'BAD_REQUEST', message: 'Malformed or oversized request' } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
  });

  return app;
}
