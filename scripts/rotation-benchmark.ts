import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODEL = 'bytedance/seedream-4';
export const PRICE_CENTS = 3;
export const CAP_CENTS = 2000;
const API = 'https://api.replicate.com/v1';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const settings = { size: '2K', max_images: 1, sequential_image_generation: 'disabled', aspect_ratio: '1:1', enhance_prompt: false };
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const statuses = ['reserved', 'uncertain', 'starting', 'processing', 'succeeded', 'failed', 'canceled'] as const;
type Status = typeof statuses[number];
type Entry = {
  key: string; angle: number; sourceHashes: string[]; prompt: string; promptHash: string; model: string; modelHash: string;
  settings: typeof settings; status: Status; jobId?: string; modelVersion?: string;
  reservedCents: number; estimatedChargeCents: number; startedAt: string; updatedAt: string; completedAt?: string;
  output?: string; outputHash?: string; outputBytes?: number; qa: 'unreviewed'; error?: string;
};
export type Ledger = { version: 1; capCents: number; priceCents: number; pricingSource: string; pricingVerifiedAt: string; entries: Record<string, Entry> };
export type BenchmarkOptions = { front: string; back: string; outputDir: string; angle: number; run?: boolean };
export type Dependencies = { fetch?: typeof fetch; token?: string; now?: () => string; delay?: (milliseconds: number) => Promise<void>; maxPolls?: number };

export function validateAngle(angle: number) {
  if (!Number.isFinite(angle) || angle < 0 || angle >= 360 || !Number.isInteger(angle / 22.5)) throw new Error('Choose one angle from 0 through 337.5 degrees in 22.5-degree steps.');
}

export function rotationPrompt(angle: number) {
  validateAngle(angle);
  return [
    'Create ONE studio product photograph of the exact garment in the two reference images. Image 1 is its front; image 2 is its back.',
    `Target turntable angle: ${angle} degrees clockwise, starting at front-facing 0 degrees. 90 degrees shows the garment right side, 180 the back, 270 the left side.`,
    'Show only this garment in a natural three-dimensional product pose, as if worn by an invisible neutral form, without a visible body, person, mannequin or hanger.',
    'Keep the entire garment centered with equal margins, fixed camera height and distance, soft even lighting, and a uniform light gray background. No collage, captions, extra garments or scene.',
    'Preserve the real color, silhouette, sleeves, leg lengths, collars, closures, pockets, fabric, logos and pattern placement. Use each original side as evidence; do not copy front graphics onto the back. Unobserved details are estimates, not measurements.',
    'Maintain the same garment shape and camera framing across the angle series. Change only the viewing angle. Output a still photograph, not video.',
  ].join('\n');
}

function freshLedger(): Ledger {
  return { version: 1, capCents: CAP_CENTS, priceCents: PRICE_CENTS, pricingSource: 'https://replicate.com/bytedance/seedream-4/api/schema', pricingVerifiedAt: '2026-10-26', entries: {} };
}

export function validateLedger(value: unknown): Ledger {
  const ledger = value as Ledger;
  if (!ledger || ledger.version !== 1 || ledger.capCents !== CAP_CENTS || ledger.priceCents !== PRICE_CENTS || !ledger.entries || typeof ledger.entries !== 'object' || Array.isArray(ledger.entries)) throw new Error('Invalid benchmark ledger. Resolve it manually before continuing.');
  for (const [key, entry] of Object.entries(ledger.entries)) {
    if (!entry || !digestPattern.test(key) || entry.key !== key || !statuses.includes(entry.status) || !Number.isInteger(entry.reservedCents) || !Number.isInteger(entry.estimatedChargeCents) || entry.reservedCents < 0 || entry.estimatedChargeCents < 0 || entry.reservedCents + entry.estimatedChargeCents !== PRICE_CENTS || (entry.jobId !== undefined && !idPattern.test(entry.jobId)) || (entry.output !== undefined && !/^[a-f0-9]{64}\.(png|jpg|webp)$/.test(entry.output))) throw new Error('Invalid benchmark ledger entry. Resolve it manually before continuing.');
  }
  if (committedCents(ledger) > CAP_CENTS) throw new Error('The benchmark ledger exceeds its authorized cap.');
  return ledger;
}

export function committedCents(ledger: Ledger) {
  return Object.values(ledger.entries).reduce((sum, entry) => sum + entry.reservedCents + entry.estimatedChargeCents, 0);
}

async function loadLedger(directory: string) {
  try { return validateLedger(JSON.parse(await readFile(path.join(directory, 'ledger.json'), 'utf8'))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return freshLedger(); throw new Error('The benchmark ledger cannot be validated. Resolve it manually before continuing.'); }
}

async function saveLedger(directory: string, ledger: Ledger) {
  const temporary = path.join(directory, `.ledger-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temporary, path.join(directory, 'ledger.json'));
}

function imageType(bytes: Uint8Array): { mime: string; extension: string } {
  if (Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { mime: 'image/png', extension: 'png' };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { mime: 'image/jpeg', extension: 'jpg' };
  if (Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP') return { mime: 'image/webp', extension: 'webp' };
  throw new Error('Use a valid PNG, JPEG or WebP image.');
}

async function readSource(filename: string) {
  if ((await stat(filename)).size > MAX_IMAGE_BYTES) throw new Error('A source image exceeds the 12 MB limit.');
  const bytes = await readFile(filename);
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('A source image is empty or too large.');
  return { hash: hash(bytes), data: `data:${imageType(bytes).mime};base64,${bytes.toString('base64')}` };
}

async function bounded(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) throw new Error('Provider returned an empty response.');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      length += next.value.length;
      if (length > limit) { await reader.cancel(); throw new Error('Provider response exceeds the permitted size.'); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

function validOutput(value: unknown): URL {
  if (typeof value !== 'string') throw new Error('Provider output is unavailable.');
  let url: URL; try { url = new URL(value); } catch { throw new Error('Provider output URL is invalid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !(url.hostname === 'replicate.delivery' || url.hostname.endsWith('.replicate.delivery'))) throw new Error('Provider output host is not allowed.');
  return url;
}

export async function runBenchmark(options: BenchmarkOptions, dependencies: Dependencies = {}) {
  validateAngle(options.angle);
  const sources = await Promise.all([readSource(options.front), readSource(options.back)]);
  const sourceHashes = sources.map(source => source.hash);
  if (sourceHashes[0] === sourceHashes[1]) throw new Error('Front and back must be distinct source images.');
  const prompt = rotationPrompt(options.angle); const promptHash = hash(prompt); const modelHash = hash(JSON.stringify({ MODEL, settings }));
  const key = hash(JSON.stringify({ sourceHashes, promptHash, modelHash, angle: options.angle }));
  const directory = path.resolve(options.outputDir);
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const insideRepo = (value: string) => value === repo || value.startsWith(repo + path.sep);
  if (insideRepo(directory)) throw new Error('Keep benchmark inputs, outputs and receipts outside the product repository.');
  if (!options.run) {
    const ledger = await loadLedger(directory);
    return { mode: 'dry-run', key, angle: options.angle, model: MODEL, prompt, newRequestCents: ledger.entries[key] ? 0 : PRICE_CENTS, committedCents: committedCents(ledger), capCents: CAP_CENTS, sourceHashes, modelHash, existingStatus: ledger.entries[key]?.status ?? null };
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (insideRepo(await realpath(directory))) throw new Error('Benchmark output resolves inside the product repository.');
  const lock = path.join(directory, '.benchmark-lock');
  try { await mkdir(lock, { mode: 0o700 }); }
  catch { throw new Error('Another benchmark run or an unresolved lock exists. Do not remove an active lock.'); }
  try {
    const ledger = await loadLedger(directory); let entry = ledger.entries[key];
    if (!entry && Object.values(ledger.entries).some(item => item.status === 'uncertain' || (item.status === 'reserved' && !item.jobId))) throw new Error('A previous request has an uncertain outcome. Reconcile the ledger before starting another paid request.');
    if (entry?.status === 'succeeded' && entry.output && entry.outputHash) {
      try { if (hash(await readFile(path.join(directory, entry.output))) === entry.outputHash) return { mode: 'cached', key, output: path.join(directory, entry.output), committedCents: committedCents(ledger) }; }
      catch { /* A known successful job can recover its missing output without a new POST. */ }
    }
    if (entry && !entry.jobId) throw new Error('A previous request has an uncertain outcome. Reconcile its ledger entry before any new paid request.');
    if (entry && ['failed', 'canceled'].includes(entry.status)) throw new Error('This request ended without a usable result. It will not be billed again automatically.');
    const token = dependencies.token ?? process.env.REPLICATE_API_TOKEN;
    if (!token?.trim()) throw new Error('Set REPLICATE_API_TOKEN locally before enabling a live benchmark.');
    const now = dependencies.now ?? (() => new Date().toISOString());
    const fetcher = dependencies.fetch ?? fetch;
    const delay = dependencies.delay ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
    const maxPolls = dependencies.maxPolls ?? 12;
    if (!Number.isInteger(maxPolls) || maxPolls < 0 || maxPolls > 60) throw new Error('Invalid polling bound.');
    const call = async (endpoint: string, method: 'GET' | 'POST', body?: unknown) => {
      let response: Response;
      try { response = await fetcher(`${API}${endpoint}`, { method, headers: { Authorization: `Bearer ${token.trim()}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(30_000) }); }
      catch { throw new Error('Provider request could not be completed; no POST was retried.'); }
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Provider request returned HTTP ${response.status}; no POST was retried.`); }
      let result: Record<string, unknown>;
      try { result = JSON.parse(Buffer.from(await bounded(response, 4 * 1024 * 1024)).toString()); }
      catch { throw new Error('Provider returned an invalid response; reconcile any uncertain request.'); }
      if (!result || typeof result.id !== 'string' || !idPattern.test(result.id) || !['starting', 'processing', 'succeeded', 'failed', 'canceled'].includes(String(result.status))) throw new Error('Provider returned an invalid prediction.');
      return result;
    };
    let prediction: Record<string, unknown>;
    if (!entry) {
      if (committedCents(ledger) + PRICE_CENTS > CAP_CENTS) throw new Error('The authorized $20 benchmark cap would be exceeded.');
      entry = { key, angle: options.angle, sourceHashes, prompt, promptHash, model: MODEL, modelHash, settings, status: 'reserved', reservedCents: PRICE_CENTS, estimatedChargeCents: 0, startedAt: now(), updatedAt: now(), qa: 'unreviewed' };
      ledger.entries[key] = entry; await saveLedger(directory, ledger);
      try { prediction = await call(`/models/${MODEL}/predictions`, 'POST', { input: { ...settings, prompt, image_input: sources.map(source => source.data) } }); }
      catch (error) { entry.status = 'uncertain'; entry.updatedAt = now(); entry.error = error instanceof Error ? error.message : 'Provider request failed.'; await saveLedger(directory, ledger); throw error; }
      entry.jobId = prediction.id as string;
    } else {
      prediction = await call(`/predictions/${entry.jobId}`, 'GET');
      if (prediction.id !== entry.jobId) throw new Error('Provider returned a different prediction identifier.');
    }
    for (let polls = 0; ; polls++) {
      if (prediction.id !== entry.jobId) throw new Error('Provider returned a different prediction identifier.');
      entry.status = prediction.status as Status; entry.updatedAt = now();
      if (typeof prediction.version === 'string' && /^[a-zA-Z0-9_.:/-]{1,200}$/.test(prediction.version)) entry.modelVersion = prediction.version;
      if (entry.status === 'succeeded') { entry.reservedCents = 0; entry.estimatedChargeCents = PRICE_CENTS; entry.completedAt ??= now(); }
      if (entry.status === 'failed' || entry.status === 'canceled') entry.completedAt ??= now();
      await saveLedger(directory, ledger);
      if (entry.status === 'failed' || entry.status === 'canceled') throw new Error(`Prediction ${entry.status}. Cost reservation remains held conservatively; no automatic retry.`);
      if (entry.status === 'succeeded') break;
      if (polls >= maxPolls) return { mode: 'pending', key, jobId: entry.jobId, status: entry.status, committedCents: committedCents(ledger) };
      await delay(5_000); prediction = await call(`/predictions/${entry.jobId}`, 'GET');
    }
    const outputs = Array.isArray(prediction.output) ? prediction.output : [prediction.output];
    if (outputs.length !== 1) { entry.status = 'uncertain'; entry.error = 'Unexpected output count; billing requires manual reconciliation.'; await saveLedger(directory, ledger); throw new Error('Provider returned an unexpected output count. Stop and reconcile billing before continuing.'); }
    const url = validOutput(outputs[0]);
    let response: Response;
    try { response = await fetcher(url.toString(), { redirect: 'error', signal: AbortSignal.timeout(30_000) }); }
    catch { throw new Error('The generated image could not be downloaded. Re-run to recover the same job.'); }
    if (!response.ok || !/^image\/(png|jpeg|webp)(;|$)/.test(response.headers.get('content-type') ?? '')) throw new Error('Provider image response was invalid.');
    let bytes: Uint8Array;
    try { bytes = await bounded(response, MAX_IMAGE_BYTES); }
    catch { throw new Error('The generated image download was incomplete or exceeded the size limit. Re-run to recover the same job.'); }
    const type = imageType(bytes);
    const filename = `${key}.${type.extension}`; const temporary = path.join(directory, `.${key}-${randomUUID()}.tmp`);
    await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' }); await rename(temporary, path.join(directory, filename));
    entry.output = filename; entry.outputHash = hash(bytes); entry.outputBytes = bytes.length; await saveLedger(directory, ledger);
    return { mode: 'succeeded', key, output: path.join(directory, filename), jobId: entry.jobId, estimatedChargeCents: entry.estimatedChargeCents, committedCents: committedCents(ledger), qa: entry.qa };
  } finally { await rm(lock, { recursive: true }); }
}

const usage = `Usage: bun scripts/rotation-benchmark.ts --front /private/front.png --back /private/back.png --out /private/benchmark --angle 0 [--run]\nDry run is the default. --run enables one paid still-image request or resumes its known job.\nStart with one angle and inspect it. Eight anchors: 0,45,90,135,180,225,270,315.\nSixteen views reuse those anchors and add: 22.5,67.5,112.5,157.5,202.5,247.5,292.5,337.5.\nAll trials sharing --out share the $20 cap. Keep the same directory for this approved benchmark.\nSuccessful outputs are cached by source, prompt, model settings and angle. No automatic POST retries.\nREPLICATE_API_TOKEN is read from the local environment; Bun loads .env.local in the working directory.\nLedger charges are estimates at $0.03/image, not provider invoices. Never remove a ledger or uncertain entry to bypass the cap.`;

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (!args.length || args.includes('--help')) { console.log(usage); }
    else {
      const values: Record<string, string> = {}; let run = false;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--run') { run = true; continue; }
        if (!['--front', '--back', '--out', '--angle'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--') || values[args[i]]) throw new Error('Invalid arguments. Use --help.');
        values[args[i]] = args[++i];
      }
      if (!['--front', '--back', '--out', '--angle'].every(key => values[key] !== undefined)) throw new Error('Supply --front, --back, --out and --angle. Use --help.');
      console.log(JSON.stringify(await runBenchmark({ front: values['--front'], back: values['--back'], outputDir: values['--out'], angle: Number(values['--angle']), run }), null, 2));
    }
  } catch (error) { console.error(error instanceof Error ? error.message : 'Benchmark failed.'); process.exitCode = 1; }
}
