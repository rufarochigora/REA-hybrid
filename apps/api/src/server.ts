import { loadEnv } from './env';
import { createApp } from './app';

const env = loadEnv();
const app = createApp(env);
app.listen(env.PORT, () => {
  console.log(`API listening on http://localhost:${env.PORT}  (env=${env.NODE_ENV}, demo=${env.DEMO_MODE}, ingest=${env.INGEST_ENABLED})`);
  if (!env.SMTP_HOST) console.log('SMTP not configured: one-time codes are printed to this console (development only).');
});
