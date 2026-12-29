import { authorizeApiV1Request, createPlatformRestHandler } from '../platform/rest.js';
import { DEFAULT_APP_ORIGIN, DaywearPlatformService } from '../platform/service.js';
import { createConfiguredPlatformStore } from '../platform/store.js';
import { authErrorResponse } from '../platform/vercel-auth.js';

const appOrigin = process.env.DAYWEAR_APP_ORIGIN?.trim() || DEFAULT_APP_ORIGIN;

const store = createConfiguredPlatformStore({ env: process.env });
const platform = new DaywearPlatformService({ store, appOrigin });
const restHandler = createPlatformRestHandler(platform);

async function fetch(request: Request): Promise<Response> {
  const auth = await authorizeApiV1Request(request, { env: process.env });
  if (!auth.ok) {
    return authErrorResponse(auth);
  }

  const response = await restHandler(request, auth.accountId, auth.actor, {
    outfitTokenPayload: auth.outfitTokenPayload,
  });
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
