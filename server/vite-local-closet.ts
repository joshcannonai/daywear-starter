import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { Plugin } from 'vite';
import type { Garment } from '../src/lib/demo-types';

// Dev middleware only. Private assets are never copied into the public bundle.
export function localClosetPlugin(): Plugin {
  const root = process.env.DAYWEAR_LOCAL_CLOSET_DIR || path.join(os.homedir(), '.daywear/local-closet');
  const generatedRoot = process.env.DAYWEAR_GENERATED_DIR || path.join(os.homedir(), '.daywear/generated');
  return {
    name: 'daywear-local-closet',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url || '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/local-closet/')) return next();
        if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
        res.setHeader('Cache-Control', 'private, no-store');
        try {
          if (url.pathname === '/api/local-closet/hanging-proof') {
            res.setHeader('Content-Type', 'image/png');
            res.end(await readFile(path.join(root, 'assets/cutouts/navy-hanging-proof-v1.png')));
            return;
          }
          const additions: Garment[] = [];
          for (const name of ['a', 'b', 'c', 'curated', 'eyewear', 'owned-a', 'owned-b', 'owned-c', 'owned-parent']) {
            try { const batch = JSON.parse(await readFile(path.join(generatedRoot, `additions-${name}.json`), 'utf8')); additions.push(...(Array.isArray(batch) ? batch : batch.garments ?? [])); } catch { /* A batch may still be generating. */ }
          }
          const generatedMatch = url.pathname.match(/^\/api\/local-closet\/generated\/([^/]+)\/([0-7]|image)$/);
          if (generatedMatch) {
            const item = additions.find(piece => piece.id === decodeURIComponent(generatedMatch[1]));
            const key = generatedMatch[2];
            const source = key === 'image' ? item?.image : item?.angleImages?.[Number(key) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7];
            if (!source) { res.writeHead(404); res.end(); return; }
            const file = await realpath(source);
            const allowed = await realpath(path.join(generatedRoot, 'generated'));
            if (!file.startsWith(`${allowed}${path.sep}`) || !file.endsWith('.png')) { res.writeHead(404); res.end(); return; }
            res.setHeader('Content-Type', 'image/png');
            res.end(await readFile(file));
            return;
          }
          const pieces = JSON.parse(await readFile(path.join(root, 'daywear-rack-prototype.json'), 'utf8')) as Garment[];
          if (url.pathname === '/api/local-closet/pieces') {
            res.setHeader('Content-Type', 'application/json');
            const generated = additions.map(piece => ({
              ...piece,
              image: path.isAbsolute(piece.image) && piece.image.startsWith(generatedRoot) ? `/api/local-closet/generated/${encodeURIComponent(piece.id)}/image` : pieces.some(original => original.id === piece.id) ? `/api/local-closet/image/${encodeURIComponent(piece.id)}` : piece.image,
              angleImages: Object.fromEntries(Object.keys(piece.angleImages ?? {}).map(angle => [angle, `/api/local-closet/generated/${encodeURIComponent(piece.id)}/${angle}`])),
            }));
            res.end(JSON.stringify([...pieces.map(piece => ({ ...piece, image: `/api/local-closet/image/${encodeURIComponent(piece.id)}` })), ...generated]));
            return;
          }
          if (url.pathname.startsWith('/api/local-closet/hanging/')) {
            const id = decodeURIComponent(url.pathname.slice('/api/local-closet/hanging/'.length));
            const allowed = ['video-5867-cream-ribbed-knit','video-5867-navy-tee','video-5867-white-tee','video-5879-black-polo','video-5879-striped-polo'];
            if (!allowed.includes(id)) { res.writeHead(404); res.end(); return; }
            res.setHeader('Content-Type', 'image/png');
            res.end(await readFile(path.join(root, 'assets/cutouts', `${id}-hanging-v2.png`)));
            return;
          }
          const id = decodeURIComponent(url.pathname.replace('/api/local-closet/image/', ''));
          const piece = pieces.find(item => item.id === id);
          if (!piece) { res.writeHead(404); res.end(); return; }
          const file = await realpath(path.join(root, 'assets', piece.image));
          const allowedRoot = await realpath(path.join(root, 'assets/cutouts'));
          if (!file.startsWith(`${allowedRoot}${path.sep}`) || !file.endsWith('.png')) { res.writeHead(404); res.end(); return; }
          res.setHeader('Content-Type', 'image/png');
          res.end(await readFile(file));
        } catch {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Local wardrobe is unavailable.' }));
        }
      });
    },
  };
}
