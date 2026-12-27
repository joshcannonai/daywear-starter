import { DAYWEAR_ORIGIN, createDaywearMcpHandler } from '../../server/daywear-mcp.js';
import { DaywearPlatformService } from '../../platform/service.js';
import { createConfiguredPlatformStore } from '../../platform/store.js';
import { authorizeVercelRequest } from '../../platform/vercel-auth.js';

const accountId = process.env.DAYWEAR_ACCOUNT_ID || 'owner-local';
const appOrigin =
  process.env.DAYWEAR_APP_ORIGIN ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : DAYWEAR_ORIGIN);

const allowedOrigins = [
  'https://chatgpt.com',
  'https://chat.openai.com',
  DAYWEAR_ORIGIN,
  'http://127.0.0.1:5176',
  'http://localhost:5176',
  ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
  ...(process.env.DAYWEAR_APP_ORIGIN ? [process.env.DAYWEAR_APP_ORIGIN] : []),
];

const store = createConfiguredPlatformStore({ env: process.env });
const platform = new DaywearPlatformService({ store, appOrigin });
const handleAgentMcp = createDaywearMcpHandler({
  platform,
  accountId,
  includeOpenDaywear: true,
  allowedOrigins,
  authorize: request => authorizeVercelRequest(request, { env: process.env }),
});

export default { fetch: handleAgentMcp };
