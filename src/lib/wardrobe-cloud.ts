import type { DemoLook, Garment } from './demo-types';
import { optimizeCloudImage } from './wardrobe-image';
import type { WardrobeFitData } from '../../cloud/fit-profile';

export type CloudDocument = { garments: Garment[]; looks: DemoLook[]; fitData?: WardrobeFitData | null };
export type CloudSnapshot = { revision: number; document: CloudDocument | null; media: Record<string, { full: string; thumbnail: string }> };
export class CloudRequestError extends Error {
  constructor(public status: number) {
    super(status === 401 ? 'Please sign in again to sync.' : status === 403 ? 'This account does not have Daywear access.' : status === 409 ? 'Your wardrobe changed on another device.' : 'Cloud sync is unavailable. Your local changes are retained.');
  }
}
export class CloudConflictError extends Error {
  constructor(public paths: string[]) { super('Both devices changed the same details. Your local changes are retained until the conflict is resolved.'); }
}
const assetPattern = /^asset:([a-f0-9]{64})$/;
const imageKeys = new Set(['image','backImage','inspirationImage','url','angleImages','rotation16Images','originalImages']);
const acceptedImageType = /^image\/(png|jpeg|webp|avif)$/;

async function normalizeWardrobeImage(source: Blob): Promise<Blob> {
  if (!source.size || source.size > 32 * 1024 * 1024) throw new Error('Unsupported wardrobe image.');
  if (acceptedImageType.test(source.type)) return source;
  if (source.type && source.type !== 'application/octet-stream') throw new Error('Unsupported wardrobe image.');

  const header = new Uint8Array(await source.slice(0, 64).arrayBuffer());
  const fourCC = (offset: number) => String.fromCharCode(...header.subarray(offset, offset + 4));
  let type: string | undefined;
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => header[index] === byte)) type = 'image/png';
  else if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) type = 'image/jpeg';
  else if (fourCC(0) === 'RIFF' && fourCC(8) === 'WEBP') type = 'image/webp';
  else if (header.length >= 16 && fourCC(4) === 'ftyp') {
    const boxSize = new DataView(header.buffer).getUint32(0);
    const brandOffsets = [8];
    for (let offset = 16; offset + 4 <= Math.min(boxSize, header.length); offset += 4) brandOffsets.push(offset);
    if (boxSize >= 16 && boxSize <= source.size && brandOffsets.some(offset => ['avif', 'avis'].includes(fourCC(offset)))) type = 'image/avif';
  }
  if (!type) throw new Error('Unsupported wardrobe image.');
  return source.slice(0, source.size, type);
}
export class CloudWardrobeClient {
  private base: string;
  private fetcher: typeof fetch;
  constructor(private options: { baseUrl: string; getToken: () => Promise<string>; fetcher?: typeof fetch }) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('Cloud sync requires HTTPS.');
    if (url.username || url.password || url.search || url.hash) throw new Error('Invalid cloud endpoint.');
    this.base = options.baseUrl.replace(/\/$/,''); this.fetcher = options.fetcher ?? fetch;
  }
  private async request(path: string, init: RequestInit, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const token = await this.options.getToken();
    signal?.throwIfAborted();
    if (!token) throw new CloudRequestError(401);
    const fetcher = this.fetcher;
    const response = await fetcher(this.base + path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal });
    if (!response.ok) throw new CloudRequestError(response.status);
    return response.json();
  }
  async get(signal?: AbortSignal): Promise<CloudSnapshot> { return this.request('/v1/wardrobe', {}, signal); }
  async push(expectedRevision: number, document: CloudDocument, signal?: AbortSignal): Promise<CloudSnapshot> {
    return this.request('/v1/wardrobe', { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({expectedRevision,document}) }, signal);
  }
  async upload(blob: Blob, hash: string, signal?: AbortSignal): Promise<string> {
    if (!/^[a-f0-9]{64}$/.test(hash) || blob.size > 32*1024*1024 || !acceptedImageType.test(blob.type)) throw new Error('Unsupported wardrobe image.');
    const result = await this.request(`/v1/assets/${hash}`, {method:'PUT',headers:{'Content-Type':blob.type},body:blob},signal);
    if (result.asset !== `asset:${hash}`) throw new Error('Cloud image receipt did not match.');
    return result.asset;
  }
}

type PrepareOptions = { upload: (blob: Blob, hash: string, signal?: AbortSignal) => Promise<string>; readBlob?: (url: string) => Promise<Blob>; optimizeBlob?: (blob: Blob) => Promise<Blob>; sourceAssets?: Map<string,string>; progress?: (completed: number,total: number) => void; signal?: AbortSignal };
function cleanCloudDocument(document: CloudDocument, sourceAssets?: Map<string,string>): CloudDocument {
  const cleanPiece = (piece: Garment): Garment => {
    const clean = structuredClone(piece) as Garment & {thumbnailImage?:string};
    delete clean.thumbnailImage;
    if (clean.videoEvidence) {
      const originals = new Set(Object.values(clean.videoEvidence.originalImages ?? {}));
      if (clean.angleImages) clean.angleImages = Object.fromEntries(Object.entries(clean.angleImages).filter(([,image])=>!originals.has(image)));
      if (clean.rotation16Images) clean.rotation16Images = Object.fromEntries(Object.entries(clean.rotation16Images).filter(([,image])=>!originals.has(image)));
      delete clean.videoEvidence.originalImages;
      if (clean.source === 'video' && !assetPattern.test(clean.image) && !sourceAssets?.has(clean.image) && !clean.videoEvidence.preparedViews?.includes('front')) throw new Error(`Review a garment-only front image for ${clean.name} before syncing.`);
      if (clean.source === 'video' && clean.backImage && !assetPattern.test(clean.backImage) && !sourceAssets?.has(clean.backImage) && !clean.videoEvidence.preparedViews?.includes('back')) delete clean.backImage;
    }
    return clean;
  };
  return { ...document, garments:document.garments.map(cleanPiece),looks:document.looks.map(look=>({...look,...(look.pieces?{pieces:look.pieces.map(cleanPiece)}:{})})) };
}

export function cloudComparableDocument(document: CloudDocument, sourceAssets: Map<string,string>): CloudDocument {
  const replace=(item:unknown,image=false):unknown=>{
    if(typeof item==='string'&&image)return sourceAssets.get(item) ?? item;
    if(Array.isArray(item))return item.map(value=>replace(value,image));
    if(item&&typeof item==='object')return Object.fromEntries(Object.entries(item).map(([key,value])=>[key,replace(value,image||imageKeys.has(key))]));
    return item;
  };
  return replace(cleanCloudDocument(document,sourceAssets)) as CloudDocument;
}

export async function prepareCloudDocument(document: CloudDocument, options: PrepareOptions): Promise<CloudDocument> {
  const sources = new Set<string>();
  const clean = cloudComparableDocument(document, options.sourceAssets ?? new Map());
  const collect = (item: unknown, image=false): void => {
    if (typeof item==='string' && image) { if (!assetPattern.test(item) && !options.sourceAssets?.has(item)) sources.add(item); return; }
    if (Array.isArray(item)) {item.forEach(value=>{collect(value,image);});return;}
    if(item && typeof item==='object') for(const [key,value] of Object.entries(item)) collect(value,image || imageKeys.has(key));
  };
  collect(clean);
  const assets = new Map(options.sourceAssets);
  const sourceTypes = new Map<string,string>();
  const byHash = new Map<string,Promise<string>>();
  const entries=[...sources];let next=0,completed=0;
  const read=options.readBlob ?? (async(url:string)=>{const response=await fetch(url,{signal:options.signal});if(!response.ok)throw new Error('A wardrobe image could not be read.');return response.blob()});
  const workers=await Promise.allSettled(Array.from({length:Math.min(3,entries.length)},async()=>{
    while(next<entries.length){options.signal?.throwIfAborted();const url=entries[next++];const source=await normalizeWardrobeImage(await read(url));options.signal?.throwIfAborted();
      const optimized=await (options.optimizeBlob ?? optimizeCloudImage)(source);
      const blob=optimized.size>0 && optimized.size<source.size && acceptedImageType.test(optimized.type) ? optimized : source;
      options.signal?.throwIfAborted();
      const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      options.signal?.throwIfAborted();let pending=byHash.get(hash);if(!pending){pending=options.upload(blob,hash,options.signal);byHash.set(hash,pending)}
      const asset=await pending;if(asset!==`asset:${hash}`)throw new Error('Cloud image receipt did not match.');assets.set(url,asset);sourceTypes.set(url,blob.type);options.sourceAssets?.set(url,asset);options.progress?.(++completed,entries.length);
    }
  }));
  for(const result of workers)if(result.status==='rejected')throw result.reason;
  const replace=(item:unknown,image=false):unknown=>{
    if(typeof item==='string'&&image)return assetPattern.test(item)?item:assets.get(item);
    if(Array.isArray(item))return item.map(value=>replace(value,image));
    if(item&&typeof item==='object'){
      const result=Object.fromEntries(Object.entries(item).map(([key,value])=>[key,replace(value,image||imageKeys.has(key))]));
      const frame=item as {url?:unknown;mimeType?:unknown};
      if(typeof frame.url==='string' && typeof frame.mimeType==='string' && sourceTypes.has(frame.url))result.mimeType=sourceTypes.get(frame.url);
      return result;
    }
    return item;
  };
  options.signal?.throwIfAborted();return replace(clean) as CloudDocument;
}

export function renderCloudSnapshot(snapshot: CloudSnapshot): {document: CloudDocument | null; sourceAssets: Map<string,string>} {
  const sourceAssets=new Map<string,string>();
  const resolve=(item:unknown):unknown=>{
    if(typeof item==='string'){const match=item.match(assetPattern);if(!match)return item;const media=snapshot.media[match[1]];if(!media)throw new Error('A cloud image is unavailable.');sourceAssets.set(media.full,item);sourceAssets.set(media.thumbnail,item);return media.full;}
    if(Array.isArray(item))return item.map(resolve);
    if(item&&typeof item==='object'){
      const result=Object.fromEntries(Object.entries(item).map(([key,value])=>[key,resolve(value)]));
      const image=(item as {image?:unknown}).image;
      if(typeof result.id==='string' && typeof result.category==='string' && typeof image==='string'&&assetPattern.test(image))result.thumbnailImage=snapshot.media[image.slice(6)].thumbnail;
      return result;
    }return item;
  };
  if (!snapshot.document) return { document: null, sourceAssets };
  const { fitData, ...wardrobe } = snapshot.document;
  const document = resolve(wardrobe) as CloudDocument;
  if (fitData !== undefined) document.fitData = fitData;
  return { document, sourceAssets };
}

export const cloudDocumentSignature=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
export function mergeCloudDocuments(base: CloudDocument, local: CloudDocument, remote: CloudDocument, preference?: 'local' | 'remote'): CloudDocument {
  const conflicts:string[]=[];
  const merge=(before:unknown,left:unknown,right:unknown,path:string):unknown=>{
    if(cloudDocumentSignature(left)===cloudDocumentSignature(right))return left;
    if(cloudDocumentSignature(before)===cloudDocumentSignature(left))return right;
    if(cloudDocumentSignature(before)===cloudDocumentSignature(right))return left;
    if(before&&left&&right&&[before,left,right].every(value=>typeof value==='object'&&!Array.isArray(value))){
      const b=before as Record<string,unknown>,l=left as Record<string,unknown>,r=right as Record<string,unknown>;const result:Record<string,unknown>={};
      for(const key of new Set([...Object.keys(b),...Object.keys(l),...Object.keys(r)])){const value=merge(b[key],l[key],r[key],`${path}.${key}`);if(value!==undefined)result[key]=value;}return result;
    }
    conflicts.push(path);return preference === 'remote' ? right : left;
  };
  const collection=<T extends {id:string}>(kind:'garments'|'looks'):T[]=>{
    const maps=[base,local,remote].map(document=>{const records=document[kind];const map=new Map(records.map(record=>[record.id,record]));if(map.size!==records.length)throw new Error('Duplicate cloud record IDs.');return map;});
    const result:T[]=[];
    for(const id of new Set(maps.flatMap(map=>[...map.keys()]))){const value=merge(maps[0].get(id),maps[1].get(id),maps[2].get(id),`${kind}.${id}`);if(value!==undefined)result.push(value as T);}return result;
  };
  const garments = collection<Garment>('garments');
  const looks = collection<DemoLook>('looks');
  let fitData: CloudDocument['fitData'];
  if (local.fitData === null || remote.fitData === null) {
    fitData = merge(base.fitData, local.fitData, remote.fitData, 'fitData') as CloudDocument['fitData'];
  } else if (base.fitData || local.fitData || remote.fitData) {
    const profile = merge(base.fitData?.profile, local.fitData?.profile, remote.fitData?.profile, 'fitData.profile') as WardrobeFitData['profile'];
    const pieces = merge(base.fitData?.pieces ?? {}, local.fitData?.pieces ?? {}, remote.fitData?.pieces ?? {}, 'fitData.pieces') as WardrobeFitData['pieces'];
    fitData = { ...(profile ? { profile } : {}), pieces };
  }
  if (conflicts.length && !preference) throw new CloudConflictError(conflicts);
  if (fitData) {
    const retained = new Set(garments.map(piece => piece.id));
    fitData = { ...fitData, pieces: Object.fromEntries(Object.entries(fitData.pieces).filter(([id]) => retained.has(id))) };
  }
  return { garments, looks, ...(fitData !== undefined ? { fitData } : {}) };
}
