import { createPlatformRestHandler } from '../platform/rest.js';
import { DaywearPlatformService } from '../platform/service.js';
import { createConfiguredPlatformStore } from '../platform/store.js';
import { authErrorResponse, authorizeVercelRequest } from '../platform/vercel-auth.js';

const appOrigin =
  process.env.DAYWEAR_APP_ORIGIN ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'https://daywear.vercel.app');

const store = createConfiguredPlatformStore({ env: process.env });
const platform = new DaywearPlatformService({ store, appOrigin });
const restHandler = createPlatformRestHandler(platform);

async function fetch(request: Request): Promise<Response> {
  const auth = await authorizeVercelRequest(request, { env: process.env });
  if (!auth.ok) {
    return authErrorResponse(auth);
  }

  const response = await restHandler(request, auth.accountId, auth.actor);
  if (!response) {
    return Response.json(
      { error: 'Platform API endpoint not found.' },
      {
        status: 404,
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  }
  if (!response.headers.has('Cache-Control')) {
    response.headers.set('Cache-Control', 'no-store');
  }
  return response;
}

export default { fetch };
