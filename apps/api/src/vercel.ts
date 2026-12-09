import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv } from './env';
import { createApp } from './app';

/**
 * Vercel serverless entry (see /api/index.js at the repo root). Exports the Express app as the request handler.
 * Misconfiguration is logged in detail (Vercel function logs) but the browser only gets a generic message.
 */
let handler: (req: IncomingMessage, res: ServerResponse) => void;
try {
  handler = createApp(loadEnv()) as unknown as typeof handler;
} catch (e) {
  console.error('Startup configuration error:', (e as Error).message);
  handler = (_req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Server is not configured correctly. See the deployment logs.' }));
  };
}
export = handler;
