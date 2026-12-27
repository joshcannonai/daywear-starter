import { readFile, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Plugin } from 'vite';
import type { Garment } from '../src/lib/demo-types';
import { isRotation16Index } from '../src/lib/garment-rotation';

const prefix = '/api/my-closet/';
const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const categories = ['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'];
type CatalogPiece = { garment: Garment; front: string; back?: string; preparedFront?: string; preparedBack?: string; inferredAngles?: Garment['angleImages']; inferredRotation16?: Garment['rotation16Images'] };

function text(value: unknown, max: number, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid catalog text');
  return value.trim();
}

function imagePath(value: unknown): string {
  const source = text(value, 500, true)!;
  if (path.isAbsolute(source) || source.includes('\\') || source.split('/').includes('..') || !imageTypes[path.extname(source).toLowerCase()]) throw new Error('Invalid image path');
  return source;
}

function parseCatalog(value: unknown): CatalogPiece[] {
  if (!Array.isArray(value) || value.length > 2000) throw new Error('Invalid catalog');
  const ids = new Set<string>();
  return value.map(entry => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid piece');
    const id = text(entry.id, 120, true)!;
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) || !categories.includes(entry.category)) throw new Error('Invalid piece identity');
    ids.add(id);
    const front = imagePath(entry.image);
    const back = entry.backImage === undefined ? undefined : imagePath(entry.backImage);
    const preparedFront = entry.preparedImage === undefined ? undefined : imagePath(entry.preparedImage);
    const preparedBack = entry.preparedBackImage === undefined ? undefined : imagePath(entry.preparedBackImage);
    let inferredAngles: Garment['angleImages'];
    if (entry.inferredAngleImages !== undefined) {
      if (!entry.inferredAngleImages || typeof entry.inferredAngleImages !== 'object' || Array.isArray(entry.inferredAngleImages)) throw new Error('Invalid inferred views');
      inferredAngles = {};
      for (const [angle, source] of Object.entries(entry.inferredAngleImages)) {
        if (!/^[0-7]$/.test(angle)) throw new Error('Invalid inferred angle');
        inferredAngles[Number(angle) as 0] = imagePath(source);
      }
    }
    let inferredRotation16: Garment['rotation16Images'];
    if (entry.inferredRotation16Images !== undefined) {
      if (!entry.inferredRotation16Images || typeof entry.inferredRotation16Images !== 'object' || Array.isArray(entry.inferredRotation16Images)) throw new Error('Invalid inferred rotation');
      inferredRotation16 = {};
      for (const [angle, source] of Object.entries(entry.inferredRotation16Images)) {
        if (!isRotation16Index(angle)) throw new Error('Invalid inferred rotation angle');
        inferredRotation16[Number(angle) as 0] = imagePath(source);
      }
    }
    if (preparedBack && !back) throw new Error('Prepared back requires a recorded back');
    if ((preparedFront || preparedBack) && !entry.videoEvidence) throw new Error('Prepared images require source evidence');
    const garment: Garment = {
      id, name: text(entry.name, 120, true)!, category: entry.category,
      subtype: text(entry.subtype, 60, true)!, color: text(entry.color, 80, true)!,
      material: text(entry.material, 120, true)!, source: 'video', wardrobeStatus: 'owned',
      image: `${prefix}image/${id}/${preparedFront ? 'prepared-front' : 'front'}`,
      ...(back ? { backImage: `${prefix}image/${id}/${preparedBack ? 'prepared-back' : 'back'}` } : {}),
      brand: text(entry.brand, 80), size: text(entry.size, 40), sourceView: text(entry.sourceView, 80),
      catalogDescription: text(entry.catalogDescription, 320),
      catalogFitNote: text(entry.catalogFitNote, 320),
      ...(inferredAngles && Object.keys(inferredAngles).length ? {
        angleImages: Object.fromEntries(Object.keys(inferredAngles).map(angle => [angle, `${prefix}image/${id}/inferred-${angle}`])),
        estimatedAngles: true,
      } : {}),
      ...(inferredRotation16 && Object.keys(inferredRotation16).length ? {
        rotation16Images: Object.fromEntries(Object.keys(inferredRotation16).map(angle => [angle, `${prefix}image/${id}/rotation16-${angle}`])),
        estimatedRotation16: true,
      } : {}),
    };
    if (entry.videoEvidence !== undefined) {
      const evidence = entry.videoEvidence;
      const timestamp = (number: unknown) => typeof number === 'number' && Number.isFinite(number) && number >= 0;
      if (!evidence || typeof evidence !== 'object' || !timestamp(evidence.frontSeconds) || (evidence.backSeconds !== undefined && !timestamp(evidence.backSeconds))) throw new Error('Invalid video evidence');
      garment.videoEvidence = {
        recording: text(evidence.recording, 120, true)!, frontSeconds: evidence.frontSeconds,
        ...(evidence.backSeconds !== undefined ? { backSeconds: evidence.backSeconds } : {}),
        notes: text(evidence.notes, 2000),
        ...((preparedFront || preparedBack) ? {
          preparedViews: [...(preparedFront ? ['front' as const] : []), ...(preparedBack ? ['back' as const] : [])],
          originalImages: { front: `${prefix}image/${id}/front`, ...(back ? { back: `${prefix}image/${id}/back` } : {}) },
        } : {}),
      };
    }
    return { garment, front, back, preparedFront, preparedBack, inferredAngles, inferredRotation16 };
  });
}

export function createMyClosetHandler(root = process.env.DAYWEAR_MY_CLOSET_DIR || path.join(os.homedir(), '.daywear/closet')) {
  const respond = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'private, no-store' } });
    let pathname: string;
    try { pathname = decodeURIComponent(new URL(request.url).pathname); }
    catch { return respond({ error: 'Invalid closet request.' }, 400); }
    const match = pathname.match(/^\/api\/my-closet\/image\/([a-zA-Z0-9_-]+)\/(front|back|prepared-front|prepared-back|inferred-[0-7]|rotation16-(?:[0-9]|1[0-5]))$/);
    if (pathname !== `${prefix}pieces` && !match) return respond({ error: 'Piece not found.' }, 404);
    let pieces: CatalogPiece[];
    try {
      let contents: string;
      try { contents = await readFile(path.join(root, 'catalog.json'), 'utf8'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return pathname === `${prefix}pieces` ? respond([]) : respond({ error: 'Piece not found.' }, 404);
        throw error;
      }
      pieces = parseCatalog(JSON.parse(contents));
    } catch { return respond({ error: 'The recording catalog could not be read. Please check the local import.' }, 422); }
    if (!match) return respond(pieces.map(piece => piece.garment));
    const piece = pieces.find(entry => entry.garment.id === match[1]);
    const source = match[2].startsWith('rotation16-') ? piece?.inferredRotation16?.[Number(match[2].slice('rotation16-'.length)) as 0] : match[2].startsWith('inferred-') ? piece?.inferredAngles?.[Number(match[2].slice(-1)) as 0] : match[2] === 'front' ? piece?.front : match[2] === 'back' ? piece?.back : match[2] === 'prepared-front' ? piece?.preparedFront : piece?.preparedBack;
    if (!source) return respond({ error: 'This view is unavailable.' }, 404);
    try {
      const allowedRoot = await realpath(root);
      const file = await realpath(path.join(root, source));
      if (!file.startsWith(`${allowedRoot}${path.sep}`) || !imageTypes[path.extname(file).toLowerCase()]) return respond({ error: 'This view is unavailable.' }, 404);
      return new Response(await readFile(file), { headers: { 'Content-Type': imageTypes[path.extname(file).toLowerCase()], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    } catch { return respond({ error: 'This view is unavailable.' }, 404); }
  };
}

export function myClosetPlugin(): Plugin {
  const handle = createMyClosetHandler();
  return {
    name: 'daywear-my-closet',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
        if (!request.url?.startsWith(prefix)) return next();
        const result = await handle(new Request(new URL(request.url, 'http://localhost'), { method: request.method }));
        response.statusCode = result.status;
        result.headers.forEach((value, key) => response.setHeader(key, value));
        response.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  };
}
