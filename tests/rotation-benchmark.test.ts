import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CAP_CENTS, committedCents, PRICE_CENTS, runBenchmark, validateAngle, validateLedger, type BenchmarkOptions } from '../scripts/rotation-benchmark';

const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
const png = (suffix: string) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from(suffix)]);
async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rotation-benchmark-')); directories.push(directory);
  const front = path.join(directory, 'front.png'); const back = path.join(directory, 'back.png');
  await writeFile(front, png('front')); await writeFile(back, png('back'));
  return { directory, options: { front, back, outputDir: path.join(directory, 'results'), angle: 0, run: true } satisfies BenchmarkOptions };
}
const prediction = (status: string, id = 'job-1', output: unknown = ['https://replicate.delivery/example/output.png']) => Response.json({ id, status, output, version: 'model-version-1' });
const image = () => new Response(png('output'), { headers: { 'Content-Type': 'image/png' } });
const readLedger = async (options: BenchmarkOptions) => JSON.parse(await readFile(path.join(options.outputDir, 'ledger.json'), 'utf8'));

test('dry-run does not require a token, create output storage, or call the provider', async () => {
  const { options } = await fixture(); let calls = 0;
  const result = await runBenchmark({ ...options, run: false }, { fetch: async () => { calls++; throw new Error('network must not run'); } });
  expect(result.mode).toBe('dry-run'); expect(result.newRequestCents).toBe(3); expect(calls).toBe(0);
  expect(await readFile(path.join(options.outputDir, 'ledger.json')).catch(() => null)).toBeNull();
});

test('one successful request reserves cost before POST, caches output, and excludes secrets and signed URLs from ledger', async () => {
  const { options } = await fixture(); const methods: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    methods.push(init?.method ?? 'GET');
    if (String(url).includes('api.replicate.com')) {
      const ledger = await readLedger(options); expect(committedCents(ledger)).toBe(PRICE_CENTS);
      const body = JSON.parse(String(init?.body)); expect(body.input.max_images).toBe(1); expect(body.input.sequential_image_generation).toBe('disabled');
      expect(body.input.image_input).toHaveLength(2);
      return prediction('succeeded', 'job-1', ['https://replicate.delivery/example/output.png?secret=signed-url']);
    }
    return image();
  };
  const first = await runBenchmark(options, { token: 'test-secret-token', fetch: fetcher });
  expect(first.mode).toBe('succeeded'); expect(methods).toEqual(['POST', 'GET']);
  const ledgerText = await readFile(path.join(options.outputDir, 'ledger.json'), 'utf8');
  expect(ledgerText).not.toContain('test-secret-token'); expect(ledgerText).not.toContain('signed-url'); expect(ledgerText).not.toContain('base64');
  expect(Object.values(JSON.parse(ledgerText).entries)[0]).toMatchObject({ reservedCents: 0, estimatedChargeCents: 3, modelVersion: 'model-version-1', qa: 'unreviewed' });
  const cached = await runBenchmark(options, { fetch: async () => { throw new Error('cache must not fetch'); } });
  expect(cached.mode).toBe('cached'); expect(cached.committedCents).toBe(3);
});

test('known pending job resumes with GET and no duplicate POST', async () => {
  const { options } = await fixture();
  const first = await runBenchmark(options, { token: 'test', maxPolls: 0, fetch: async () => prediction('processing') });
  expect(first.mode).toBe('pending');
  const methods: string[] = [];
  const second = await runBenchmark(options, { token: 'test', fetch: async (url, init) => { methods.push(init?.method ?? 'GET'); return String(url).includes('api.replicate.com') ? prediction('succeeded') : image(); } });
  expect(second.mode).toBe('succeeded'); expect(methods).toEqual(['GET', 'GET']); expect(second.committedCents).toBe(3);
});

test('uncertain POST is never retried and blocks additional angles until reconciled', async () => {
  const { options } = await fixture(); let calls = 0;
  const deps = { token: 'test', fetch: (async () => { calls++; throw new Error('private network detail'); }) as typeof fetch };
  await expect(runBenchmark(options, deps)).rejects.toThrow('no POST was retried');
  await expect(runBenchmark(options, deps)).rejects.toThrow('uncertain outcome');
  await expect(runBenchmark({ ...options, angle: 45 }, deps)).rejects.toThrow('uncertain outcome');
  expect(calls).toBe(1); expect(committedCents(await readLedger(options))).toBe(3);
  expect(await readFile(path.join(options.outputDir, 'ledger.json'), 'utf8')).not.toContain('private network detail');
});

test('cap counts all requests in the directory and rejects altered reservation accounting', async () => {
  const { options } = await fixture();
  await runBenchmark(options, { token: 'test', maxPolls: 0, fetch: async () => prediction('processing') });
  const ledger = await readLedger(options); const template = Object.values(ledger.entries)[0] as Record<string, unknown>;
  for (let i = 1; i < 666; i++) { const key = createHash('sha256').update(`old-${i}`).digest('hex'); ledger.entries[key] = { ...template, key }; }
  expect(committedCents(ledger)).toBe(1998); expect(CAP_CENTS).toBe(2000);
  await writeFile(path.join(options.outputDir, 'ledger.json'), JSON.stringify(ledger));
  await expect(runBenchmark({ ...options, angle: 45 }, { token: 'test', fetch: async () => { throw new Error('must not fetch'); } })).rejects.toThrow('cap would be exceeded');
  const key = Object.keys(ledger.entries)[0]; ledger.entries[key].reservedCents = 0;
  expect(() => validateLedger(ledger)).toThrow('Invalid benchmark ledger entry');
});

test('cache is isolated by source and angle, while eight anchors are reusable in the sixteen-view set', async () => {
  const { options } = await fixture(); let posts = 0;
  const deps = { token: 'test', fetch: (async (url, init) => { if (init?.method === 'POST') { posts++; return prediction('succeeded', `job-${posts}`); } return image(); }) as typeof fetch };
  await runBenchmark(options, deps);
  await runBenchmark({ ...options, angle: 22.5 }, deps);
  expect((await runBenchmark(options, deps)).mode).toBe('cached');
  await writeFile(options.front, png('changed-front'));
  await runBenchmark(options, deps);
  expect(posts).toBe(3); expect(committedCents(await readLedger(options))).toBe(9);
});

test('unexpected output count halts later spending rather than silently undercounting images', async () => {
  const { options } = await fixture(); let posts = 0;
  const deps = { token: 'test', fetch: (async () => { posts++; return prediction('succeeded', 'job-1', ['https://replicate.delivery/a.png', 'https://replicate.delivery/b.png']); }) as typeof fetch };
  await expect(runBenchmark(options, deps)).rejects.toThrow('unexpected output count');
  await expect(runBenchmark({ ...options, angle: 45 }, deps)).rejects.toThrow('uncertain outcome');
  expect(posts).toBe(1);
});

test('output host validation prevents arbitrary downloads and missing output recovery never creates a new job', async () => {
  const { options } = await fixture(); let calls = 0;
  await expect(runBenchmark(options, { token: 'test', fetch: async () => { calls++; return prediction('succeeded', 'job-1', ['https://example.com/private.png']); } })).rejects.toThrow('host is not allowed');
  expect(calls).toBe(1);
  const methods: string[] = [];
  await runBenchmark(options, { token: 'test', fetch: async (url, init) => { methods.push(init?.method ?? 'GET'); return String(url).includes('api.replicate.com') ? prediction('succeeded') : image(); } });
  expect(methods).toEqual(['GET', 'GET']);
});

test('angle, distinct references, and private output boundaries are validated before provider calls', async () => {
  for (const angle of [-1, 360, NaN, 1, 22]) expect(() => validateAngle(angle)).toThrow();
  for (const angle of [0, 22.5, 45, 337.5]) expect(() => validateAngle(angle)).not.toThrow();
  const { options } = await fixture();
  await expect(runBenchmark({ ...options, back: options.front })).rejects.toThrow('distinct source images');
  await expect(runBenchmark({ ...options, run: false, outputDir: path.resolve('public/benchmark') })).rejects.toThrow('outside the product repository');
});
