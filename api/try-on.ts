import { createTryOnHandler } from '../server/seedream.js';

// Web-standard Vercel Function: credentials stay exclusively in the server environment.
export default { fetch: createTryOnHandler({ env: process.env }) };
