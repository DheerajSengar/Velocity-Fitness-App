import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { SocialService } from './modules/social/socialService.js';
import { createCaptureService } from './modules/territory/captureService.js';

const env = loadEnv();
const client = await MongoClient.connect(env.MONGODB_URI);
const captures = createCaptureService({ client, dbName: env.MONGODB_DB_NAME });
const social = new SocialService(client.db(env.MONGODB_DB_NAME), captures);
await social.ensureIndexes();

createApp({ social, jwtSecret: env.JWT_SECRET }).listen(env.PORT, () => {
  console.log(`Backend listening on port ${env.PORT} (${env.NODE_ENV})`);
});
