import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { logInfo } from './shared/observability.js';
import { SocialService } from './modules/social/socialService.js';
import { createCaptureService } from './modules/territory/captureService.js';

const env = loadEnv();
const client = await MongoClient.connect(env.MONGODB_URI);
const db = client.db(env.MONGODB_DB_NAME);
const captures = createCaptureService({ client, dbName: env.MONGODB_DB_NAME });
const social = new SocialService(db, captures);
await social.ensureIndexes();

const checkReady = async () => {
  await db.command({ ping: 1 });
  return true;
};

createApp({ social, jwtSecret: env.JWT_SECRET, checkReady }).listen(env.PORT, () => {
  logInfo('server_started', { port: env.PORT, env: env.NODE_ENV });
});
