import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMyClosetHandler, myClosetPlugin } from '../server/vite-my-closet';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
const piece = { id: 'blue-shirt', name: 'Blue shirt', category: 'Tops', subtype: 'Shirt', color: 'Blue', material: 'Not confirmed', source: 'video', image: 'images/front.png', backImage: 'images/back.jpg', brand: 'Recorded brand', videoEvidence: { recording: 'Recording 1', frontSeconds: 25.5, backSeconds: 31, notes: 'Size not confirmed.' } };
const request = (suffix: string, method = 'GET') => new Request(`http://localhost/api/my-closet/${suffix}`, { method });

async function fixture(catalog: unknown = [piece]) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'daywear-my-closet-test-'));
  directories.push(root);
  await mkdir(path.join(root, 'images'));
  await writeFile(path.join(root, 'images/front.png'), Buffer.from('front image bytes'));
  await writeFile(path.join(root, 'images/back.jpg'), Buffer.from('back image bytes'));
  await writeFile(path.join(root, 'catalog.json'), JSON.stringify(catalog));
  return { root, handle: createMyClosetHandler(root) };
}

describe('private recording catalog', () => {
  test('includes the catalog description and fit observation as separate bounded fields', async () => {
    const { root, handle } = await fixture([{ ...piece, catalogDescription: 'Blue button-front shirt.', catalogFitNote: 'The sleeves feel long.' }]);
    const [item] = await (await handle(request('pieces'))).json();
    expect(item.catalogDescription).toBe('Blue button-front shirt.');
    expect(item.catalogFitNote).toBe('The sleeves feel long.');
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, catalogFitNote: 'x'.repeat(321) }]));
    expect((await handle(request('pieces'))).status).toBe(422);
  });

  test('sixteen-view inferred maps preserve legacy source views and reject unavailable angles', async () => {
    const { root, handle } = await fixture([{ ...piece, inferredRotation16Images: { 1: 'images/angle.webp', 15: 'images/angle.webp' } }]);
    await writeFile(path.join(root, 'images/angle.webp'), 'sixteen-view fixture');
    const [item] = await (await handle(request('pieces'))).json();
    expect(item.rotation16Images).toEqual({ 1: '/api/my-closet/image/blue-shirt/rotation16-1', 15: '/api/my-closet/image/blue-shirt/rotation16-15' });
    expect(item.estimatedRotation16).toBe(true);
    expect(item.angleImages).toBeUndefined();
    expect(item.backImage).toBe('/api/my-closet/image/blue-shirt/back');
    expect(await (await handle(request('image/blue-shirt/rotation16-15'))).text()).toBe('sixteen-view fixture');
    expect((await handle(request('image/blue-shirt/rotation16-3'))).status).toBe(404);
    expect((await handle(request('image/blue-shirt/rotation16-16'))).status).toBe(404);
  });

  test('sixteen-view catalog paths reject traversal, malformed indices, and escaping symlinks', async () => {
    const { root, handle } = await fixture();
    for (const inferredRotation16Images of [null, [], { 16: 'images/front.png' }, { '01': 'images/front.png' }, { 1: '../secret.png' }, { 1: '/tmp/secret.png' }, { 1: 'images/private.txt' }]) {
      await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, inferredRotation16Images }]));
      expect((await handle(request('pieces'))).status).toBe(422);
    }
    const outside = await mkdtemp(path.join(os.tmpdir(), 'daywear-rotation16-outside-')); directories.push(outside);
    await writeFile(path.join(outside, 'secret.png'), 'outside');
    await symlink(path.join(outside, 'secret.png'), path.join(root, 'images/rotation.png'));
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, inferredRotation16Images: { 15: 'images/rotation.png' } }]));
    expect((await handle(request('image/blue-shirt/rotation16-15'))).status).toBe(404);
  });
  test('inferred angles are labeled estimates and keep recorded source views intact', async () => {
    const { root, handle } = await fixture([{ ...piece, inferredAngleImages: { 1: 'images/angle.webp', 4: 'images/angle.webp' } }]);
    await writeFile(path.join(root, 'images/angle.webp'), 'inferred image fixture');
    const [item] = await (await handle(request('pieces'))).json();
    expect(item.estimatedAngles).toBe(true);
    expect(item.angleImages).toEqual({ 1: '/api/my-closet/image/blue-shirt/inferred-1', 4: '/api/my-closet/image/blue-shirt/inferred-4' });
    expect(item.image).toBe('/api/my-closet/image/blue-shirt/front');
    expect(item.backImage).toBe('/api/my-closet/image/blue-shirt/back');
    expect(item.videoEvidence).toEqual(piece.videoEvidence);
    const angle = await handle(request('image/blue-shirt/inferred-1'));
    expect(angle.headers.get('content-type')).toBe('image/webp');
    expect(angle.headers.get('cache-control')).toBe('private, no-store');
    expect(await angle.text()).toBe('inferred image fixture');
    expect(await (await handle(request('image/blue-shirt/back'))).text()).toBe('back image bytes');
    expect((await handle(request('image/blue-shirt/inferred-2'))).status).toBe(404);
    expect((await handle(request('image/blue-shirt/inferred-8'))).status).toBe(404);
  });

  test('inferred back never becomes a recorded back, and empty maps do not claim estimates', async () => {
    const { root, handle } = await fixture([{ ...piece, backImage: undefined, inferredAngleImages: { 4: 'images/front.png' } }]);
    const [item] = await (await handle(request('pieces'))).json();
    expect(item.backImage).toBeUndefined();
    expect(item.angleImages[4]).toBe('/api/my-closet/image/blue-shirt/inferred-4');
    expect((await handle(request('image/blue-shirt/back'))).status).toBe(404);
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, inferredAngleImages: {} }]));
    const [empty] = await (await handle(request('pieces'))).json();
    expect(empty.estimatedAngles).toBeUndefined();
    expect(empty.angleImages).toBeUndefined();
  });

  test('inferred views reject invalid angles and unsafe paths, including escaping symlinks', async () => {
    const { root, handle } = await fixture();
    for (const inferredAngleImages of [null, [], { 8: 'images/front.png' }, { '01': 'images/front.png' }, { 1: '../secret.png' }, { 1: '/tmp/secret.png' }, { 1: 'images/private.txt' }]) {
      await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, inferredAngleImages }]));
      expect((await handle(request('pieces'))).status).toBe(422);
    }
    const outside = await mkdtemp(path.join(os.tmpdir(), 'daywear-inferred-outside-'));
    directories.push(outside);
    await writeFile(path.join(outside, 'secret.png'), 'outside');
    await symlink(path.join(outside, 'secret.png'), path.join(root, 'images/angle.png'));
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, inferredAngleImages: { 1: 'images/angle.png' } }]));
    expect((await handle(request('image/blue-shirt/inferred-1'))).status).toBe(404);
  });

  test('prepared views use distinct routes while original evidence remains retrievable', async () => {
    const { root, handle } = await fixture([{ ...piece, preparedImage: 'images/clean.png' }]);
    await writeFile(path.join(root, 'images/clean.png'), 'clean garment bytes');
    const [item] = await (await handle(request('pieces'))).json();
    expect(item.image).toBe('/api/my-closet/image/blue-shirt/prepared-front');
    expect(item.backImage).toBe('/api/my-closet/image/blue-shirt/back');
    expect(item.videoEvidence.preparedViews).toEqual(['front']);
    expect(item.videoEvidence.originalImages.front).toBe('/api/my-closet/image/blue-shirt/front');
    expect(await (await handle(request('image/blue-shirt/prepared-front'))).text()).toBe('clean garment bytes');
    expect(await (await handle(request('image/blue-shirt/front'))).text()).toBe('front image bytes');
    expect((await handle(request('image/blue-shirt/prepared-back'))).status).toBe(404);
  });

  test('prepared views cannot invent a missing back or escape the private root', async () => {
    const { root, handle } = await fixture();
    for (const entry of [{ ...piece, preparedImage: '../outside.png' }, { ...piece, backImage: undefined, preparedBackImage: 'images/back.jpg' }, { ...piece, videoEvidence: undefined, preparedImage: 'images/front.png' }]) {
      await writeFile(path.join(root, 'catalog.json'), JSON.stringify([entry]));
      expect((await handle(request('pieces'))).status).toBe(422);
    }
  });

  test('returns only public route identifiers and validated evidence, never filesystem paths', async () => {
    const { root, handle } = await fixture([{ ...piece, privatePath: '/Users/private/source.mov', angleImages: { 1: '/Users/private/secret.png' } }]);
    const response = await handle(request('pieces'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.text();
    expect(body).not.toContain(root);
    expect(body).not.toContain('/Users/');
    expect(JSON.parse(body)).toEqual([{ id: piece.id, name: piece.name, category: piece.category, subtype: piece.subtype, color: piece.color, material: piece.material, brand: piece.brand, source: 'video', wardrobeStatus: 'owned', image: '/api/my-closet/image/blue-shirt/front', backImage: '/api/my-closet/image/blue-shirt/back', videoEvidence: piece.videoEvidence }]);
  });

  test('serves recorded front and back with correct MIME and no-store', async () => {
    const { handle } = await fixture();
    const front = await handle(request('image/blue-shirt/front'));
    expect(front.status).toBe(200);
    expect(front.headers.get('content-type')).toBe('image/png');
    expect(front.headers.get('cache-control')).toBe('private, no-store');
    expect(await front.text()).toBe('front image bytes');
    const back = await handle(request('image/blue-shirt/back'));
    expect(back.headers.get('content-type')).toBe('image/jpeg');
    expect(await back.text()).toBe('back image bytes');
  });

  test('missing back stays missing and unknown pieces do not fall back to a front', async () => {
    const { handle } = await fixture([{ ...piece, backImage: undefined }]);
    expect((await handle(request('image/blue-shirt/back'))).status).toBe(404);
    expect((await handle(request('image/unknown/front'))).status).toBe(404);
    expect((await (await handle(request('pieces'))).json())[0].backImage).toBeUndefined();
  });

  test('missing catalog returns an honest empty collection; malformed catalogs report an error', async () => {
    const { root, handle } = await fixture();
    await rm(path.join(root, 'catalog.json'));
    expect(await (await handle(request('pieces'))).json()).toEqual([]);
    expect((await handle(request('image/blue-shirt/front'))).status).toBe(404);
    await writeFile(path.join(root, 'catalog.json'), '{broken');
    expect((await handle(request('pieces'))).status).toBe(422);
  });

  test('rejects traversal, absolute paths, unsupported images and invalid metadata', async () => {
    const { root, handle } = await fixture();
    for (const image of ['../outside.png', '/tmp/outside.png', 'images\\outside.png', 'images/private.txt']) {
      await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, image }]));
      expect((await handle(request('pieces'))).status).toBe(422);
    }
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([{ ...piece, videoEvidence: { recording: 'Recording 1', frontSeconds: -1 } }]));
    expect((await handle(request('pieces'))).status).toBe(422);
    await writeFile(path.join(root, 'catalog.json'), JSON.stringify([piece, piece]));
    expect((await handle(request('pieces'))).status).toBe(422);
  });

  test('rejects image symlinks that escape the configured root', async () => {
    const { root, handle } = await fixture();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'daywear-my-closet-outside-'));
    directories.push(outside);
    await writeFile(path.join(outside, 'secret.png'), 'private outside bytes');
    await rm(path.join(root, 'images/front.png'));
    await symlink(path.join(outside, 'secret.png'), path.join(root, 'images/front.png'));
    const response = await handle(request('image/blue-shirt/front'));
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(outside);
  });

  test('handles malformed encoding, limits methods and remains development-only', async () => {
    const { handle } = await fixture();
    expect((await handle(request('image/%E0%A4%A/front'))).status).toBe(400);
    const post = await handle(request('pieces', 'POST'));
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    expect(myClosetPlugin().apply).toBe('serve');
    expect(myClosetPlugin().configurePreviewServer).toBeUndefined();
  });
});
