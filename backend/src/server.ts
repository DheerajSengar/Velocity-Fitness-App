import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
createApp().listen(env.PORT, () => {
  console.log(`Backend listening on port ${env.PORT} (${env.NODE_ENV})`);
});
