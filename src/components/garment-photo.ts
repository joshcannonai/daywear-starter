export const GARMENT_PHOTO_LIMIT = 20 * 1024 * 1024;
export type GarmentPhoto = { url:string; width:number; height:number; mimeType:string; bytes:number };
type ImageDimensions = Pick<GarmentPhoto,'width'|'height'>;
type PhotoDependencies = { createURL:(file:File)=>string; revokeURL:(url:string)=>void; decode:(url:string,signal:AbortSignal)=>Promise<ImageDimensions> };
function ensureActive(signal:AbortSignal) {if(signal.aborted)throw new DOMException('Photo import canceled','AbortError')}
function imageFormat(bytes:Uint8Array):string|null {
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if([137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value))return 'image/png';
  const text=(start:number,end:number)=>String.fromCharCode(...bytes.slice(start,end));
  if(text(0,4)==='RIFF'&&text(8,12)==='WEBP')return 'image/webp';
  if(text(4,8)==='ftyp'&&/avif|avis/.test(text(8,Math.min(bytes.length,64))))return 'image/avif';
  return null;
}
function decodePhoto(url:string,signal:AbortSignal):Promise<ImageDimensions> {
  ensureActive(signal);
  return new Promise((resolve,reject)=>{
    const image=new Image();
    const cleanup=()=>{clearTimeout(timer);image.onload=null;image.onerror=null;signal.removeEventListener('abort',abort)};
    const abort=()=>{cleanup();image.src='';reject(new DOMException('Photo import canceled','AbortError'))};
    const timer=setTimeout(()=>{cleanup();image.src='';reject(new Error('This photo took too long to open. Try a smaller image.'))},15000);
    image.onload=()=>{cleanup();if(image.naturalWidth>0&&image.naturalHeight>0)resolve({width:image.naturalWidth,height:image.naturalHeight});else reject(new Error('This photo has no readable image. Choose another file.'))};
    image.onerror=()=>{cleanup();reject(new Error('This browser cannot open that photo. Try a JPG or PNG.'))};
    signal.addEventListener('abort',abort,{once:true});image.src=url;
  });
}
/** Validate the actual image format and browser decoding before handing its local URL to the caller. */
export async function inspectGarmentPhoto(file:File,signal:AbortSignal,overrides:Partial<PhotoDependencies>={}):Promise<GarmentPhoto> {
  ensureActive(signal);
  if(!file.size)throw new Error('This file is empty. Choose a clothing photo.');
  if(file.size>GARMENT_PHOTO_LIMIT)throw new Error('Keep each clothing photo under 20 MB.');
  const allowed=['image/jpeg','image/png','image/webp','image/avif'];
  if(file.type&&!allowed.includes(file.type))throw new Error('Use JPG, PNG, WebP, or AVIF. Convert HEIC photos to JPG first.');
  const header=new Uint8Array(await file.slice(0,64).arrayBuffer());ensureActive(signal);
  const mimeType=imageFormat(header);
  if(!mimeType||(file.type&&mimeType!==file.type))throw new Error('This is not a readable JPG, PNG, WebP, or AVIF photo.');
  const deps:PhotoDependencies={createURL:file=>URL.createObjectURL(file),revokeURL:url=>URL.revokeObjectURL(url),decode:decodePhoto,...overrides};
  const url=deps.createURL(file);
  try {const dimensions=await deps.decode(url,signal);ensureActive(signal);return {url,...dimensions,mimeType,bytes:file.size}}
  catch(error){deps.revokeURL(url);throw error}
}
