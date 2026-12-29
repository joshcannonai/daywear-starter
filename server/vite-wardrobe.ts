import type { Plugin } from 'vite';
import { handleProductImport } from './product-import';
import { createLookShareHandler } from './look-share';
import { createDaywearMcpHandler } from './daywear-mcp';
import { authorizeApiV1Request, createPlatformRestHandler } from '../platform/rest';
import { DaywearPlatformService } from '../platform/service';
import { createConfiguredPlatformStore } from '../platform/store';
import { authErrorResponse, authorizeVercelRequest } from '../platform/vercel-auth';

export function wardrobePlugin(): Plugin {
  const share = createLookShareHandler();
  const store = createConfiguredPlatformStore();
  const platform = new DaywearPlatformService({ store });
  const platformRest = createPlatformRestHandler(platform);
  const agentMcp = createDaywearMcpHandler({
    platform,
    accountId: 'owner-local',
    includeOpenDaywear: true,
    authorize: request => authorizeVercelRequest(request, { env: process.env }),
  });

  const middleware = async (req: any, res: any, next: () => void) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const isPlatformRest = url.pathname.startsWith('/api/v1/');
    const isAgentMcp = url.pathname === '/api/agent/mcp' || url.pathname === '/api/mcp';
    const legacyHandler =
      url.pathname === '/api/product-import'
        ? handleProductImport
        : url.pathname === '/api/look-share'
          ? share
          : null;

    if (!isPlatformRest && !isAgentMcp && !legacyHandler) {
      next();
      return;
    }

    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4_000_000) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request too large.' }));
          return;
        }
        chunks.push(chunk);
      }

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers ?? {})) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      if (!headers.has('content-type') && !['GET', 'HEAD'].includes(req.method)) {
        headers.set('content-type', 'application/json');
      }

      const request = new Request(url, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      });

      let response: Response | null;
      if (isPlatformRest) {
        const auth = await authorizeApiV1Request(request, { env: process.env });
        response = auth.ok
          ? await platformRest(request, auth.accountId, auth.actor, {
              outfitTokenPayload: auth.outfitTokenPayload,
            })
          : authErrorResponse(auth);
      } else if (isAgentMcp) {
        response = await agentMcp(request);
      } else {
        response = await legacyHandler!(request);
      }

      if (!response) {
        next();
        return;
      }

      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'The request could not be completed.' }));
    }
  };

  return {
    name: 'daywear-wardrobe',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
