// Vercel serverless function: all /api/* requests are rewritten here (see vercel.json).
// The Express app is compiled by `npm run build` into apps/api/dist.
import handler from '../apps/api/dist/vercel.js';
export default handler;
