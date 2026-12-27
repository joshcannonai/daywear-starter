import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { createTryOnHandler } from './seedream';
import type { SeedreamDependencies } from './seedream';

/** Cancellation drains the incoming body instead of destroying the socket, allowing a clean 413 response. */
function incomingBody(request: IncomingMessage): ReadableStream<Uint8Array> {
  let cleanup = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const data = (chunk: Buffer) => { controller.enqueue(chunk); request.pause(); };
      const end = () => { cleanup(); controller.close(); };
      const error = () => { cleanup(); controller.error(new Error('Request body interrupted.')); };
      cleanup = () => { request.off('data', data); request.off('end', end); request.off('error', error); request.off('aborted', error); };
      request.on('data', data); request.on('end', end); request.on('error', error); request.on('aborted', error);
      request.pause();
    },
    pull() { request.resume(); },
    cancel() { cleanup(); request.resume(); },
  });
}

export function createTryOnMiddleware(dependencies: SeedreamDependencies) {
  const handle = createTryOnHandler(dependencies);
  return async (incoming: IncomingMessage, outgoing: ServerResponse, next: () => void) => {
    const url = new URL(incoming.url ?? '/', 'http://localhost');
    if (url.pathname !== '/api/try-on') { next(); return; }
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const method = incoming.method ?? 'GET';
      const init: RequestInit & { duplex?: 'half' } = { method, headers };
      if (method !== 'GET' && method !== 'HEAD') { init.body = incomingBody(incoming); init.duplex = 'half'; }
      const request = new Request(url, init);
      const response = await handle(request);
      if (!request.bodyUsed) await request.body?.cancel().catch(() => undefined);
      outgoing.statusCode = response.status;
      response.headers.forEach((value, key) => outgoing.setHeader(key, value));
      if (response.body) {
        const reader = response.body.getReader();
        const close = () => { void reader.cancel().catch(() => undefined); };
        outgoing.once('close', close);
        try {
          while (!outgoing.destroyed) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!outgoing.write(value)) await new Promise<void>(resolve => {
              const ready = () => { outgoing.off('drain', ready); outgoing.off('close', ready); resolve(); };
              outgoing.once('drain', ready); outgoing.once('close', ready);
            });
          }
        } finally { outgoing.off('close', close); reader.releaseLock(); }
      }
      outgoing.end();
    } catch {
      if (!outgoing.headersSent) {
        outgoing.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        outgoing.end(JSON.stringify({ error: 'The generation request could not be completed.' }));
      } else outgoing.destroy();
    }
  };
}

export function tryOnPlugin(dependencies: SeedreamDependencies): Plugin {
  return {
    name: 'daywear-try-on',
    configureServer(server) { server.middlewares.use(createTryOnMiddleware(dependencies)); },
    configurePreviewServer(server) { server.middlewares.use(createTryOnMiddleware(dependencies)); },
  };
}
