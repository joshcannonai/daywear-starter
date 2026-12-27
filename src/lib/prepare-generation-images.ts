import type { ReferenceAsset } from '../components/reference-session';
import type { Garment } from './demo-types';
import { GENERATION_RECIPE_VERSION } from './generation-types';
import type { GenerationGarment } from './generation-types';

export const MAX_GENERATION_REQUEST_BYTES = 3.8 * 1024 * 1024;
const IMAGE_BUDGET = 3 * 1024 * 1024;
const CONTINUITY_BUDGET = 480 * 1024;
export type GenerationInput = { mode?: 'outfit'|'garment-angles'|'inspiration-try-on'; inspirationImage?: string; references: ReferenceAsset[]; primaryId: string | null; garments: Garment[] };
export type PreparedGenerationImages = { inspirationImage?: string; references: string[]; garments: GenerationGarment[] };

export function generationSignature(input: GenerationInput): string {
  return JSON.stringify({
    recipe: GENERATION_RECIPE_VERSION, mode: input.mode, inspirationImage: input.inspirationImage,
    references: input.references.map(reference=>[reference.id,reference.digest,reference.kind]),
    primary: input.primaryId,
    garments: [...input.garments].sort((a,b)=>a.id.localeCompare(b.id)).map(piece=>[piece.id,piece.name,piece.category,piece.color,piece.material,piece.size,piece.brand,piece.subtype,piece.image,piece.backImage,input.mode==='garment-angles'?undefined:[piece.angleImages,piece.estimatedAngles]]),
  });
}
export function generationReferenceLimit(garments: Garment[]): number {
  return Math.max(1, Math.min(5, 9 - garments.reduce((count, piece) => count + 1 + Number(garments.length < 5 && Boolean(piece.backImage)), 0)));
}
export function orderedReferencePhotos(input: Pick<GenerationInput,'references'|'primaryId'>, limit = 5) {
  return [...input.references.filter(asset=>asset.kind==='photo')].sort((a,b)=>a.id===input.primaryId?-1:b.id===input.primaryId?1:0).slice(0,limit);
}
// A full turn starts and finishes facing front; omit the endpoint to avoid sampling it twice.
// These are time samples, not detected body angles or a quality-ranked frame selection.
export function videoFrameSampleTimes(duration: number, limit = 5): number[] {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('This video has no readable duration. Try a new recording of one slow, complete turn.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) {
    throw new Error('Video reference sampling requires between one and five frames.');
  }
  return Array.from({ length: limit }, (_, index) => duration * index / limit);
}
function checkAbort(signal:AbortSignal) { if(signal.aborted)throw new DOMException('Generation canceled','AbortError'); }
function loadImage(url:string,signal:AbortSignal):Promise<HTMLImageElement> {
  checkAbort(signal);
  return new Promise((resolve,reject)=>{
    const image=new Image();image.crossOrigin='anonymous';
    const cleanup=()=>{clearTimeout(timer);image.onload=null;image.onerror=null;signal.removeEventListener('abort',abort)};
    const abort=()=>{cleanup();image.src='';reject(new DOMException('Generation canceled','AbortError'))};
    const timer=setTimeout(()=>{cleanup();image.src='';reject(new Error('A reference image took too long to load. Try another photo.'))},15000);
    signal.addEventListener('abort',abort,{once:true});
    image.onload=()=>{cleanup();if(!image.naturalWidth||!image.naturalHeight)reject(new Error('A reference image could not be read.'));else resolve(image)};
    image.onerror=()=>{cleanup();reject(new Error('A reference image could not be read. Try another photo.'))};
    image.src=url;
  });
}
function encodeCanvas(source:CanvasImageSource,width:number,height:number,budget:number,signal:AbortSignal,crop?:{x:number;y:number;width:number;height:number}):string {
  checkAbort(signal);
  let maxSide=1536;
  for(let attempt=0;attempt<8;attempt++) {
    const scale=Math.min(1,maxSide/Math.max(width,height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const context=canvas.getContext('2d');if(!context)throw new Error('This browser cannot prepare generation images.');
    context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);
    if(crop)context.drawImage(source,crop.x,crop.y,crop.width,crop.height,0,0,canvas.width,canvas.height);
    else context.drawImage(source,0,0,canvas.width,canvas.height);
    const encoded=canvas.toDataURL('image/jpeg',Math.max(.56,.86-attempt*.035));
    canvas.width=0;canvas.height=0;
    if(encoded.length<=budget)return encoded;
    maxSide=Math.round(maxSide*.8);
  }
  throw new Error('These images are too large to prepare. Try a smaller reference recording or smaller clothing images.');
}
function mediaEvent(video:HTMLVideoElement,event:string,signal:AbortSignal):Promise<void> {
  checkAbort(signal);
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer);video.removeEventListener(event,done);video.removeEventListener('error',failed);signal.removeEventListener('abort',aborted)};
    const done=()=>{cleanup();resolve()};
    const failed=()=>{cleanup();reject(new Error('This video could not be decoded. Try a new MP4 or WebM recording.'))};
    const aborted=()=>{cleanup();reject(new DOMException('Generation canceled','AbortError'))};
    const timer=setTimeout(()=>{cleanup();reject(new Error('The reference video took too long to read. Try a shorter recording of one slow, complete turn.'))},15000);
    video.addEventListener(event,done,{once:true});video.addEventListener('error',failed,{once:true});signal.addEventListener('abort',aborted,{once:true});
  });
}
async function videoFrames(reference:ReferenceAsset,budget:number,signal:AbortSignal,limit:number) {
  const video=document.createElement('video');video.muted=true;video.defaultMuted=true;video.playsInline=true;video.preload='auto';
  try {
    const metadata=mediaEvent(video,'loadedmetadata',signal);video.src=reference.url;await metadata;
    if(video.readyState<2)await mediaEvent(video,'loadeddata',signal);
    const times=videoFrameSampleTimes(video.duration,limit);
    if(!Number.isFinite(video.videoWidth)||!Number.isFinite(video.videoHeight)||video.videoWidth<128||video.videoHeight<128) {
      throw new Error('This video is too small to use as a reference. Record a clearer video with your full body in view.');
    }
    const frames:string[]=[];
    for(const time of times) {
      checkAbort(signal);
      if(video.currentTime!==time){const seek=mediaEvent(video,'seeked',signal);video.currentTime=time;await seek}
      frames.push(encodeCanvas(video,video.videoWidth,video.videoHeight,budget,signal));
    }
    return frames;
  } finally {video.pause();video.removeAttribute('src');video.load()}
}
export type GarmentImagePlan = { piece: Garment; image: string; imageAngle?: number; imageEstimated?: boolean; sourceImage?: string; backImage?: string };
/** Reserve continuity first, then keep original evidence within the provider's ten-image limit. */
export function planGarmentImages(input: GenerationInput, angle: number, referenceCount: number): GarmentImagePlan[] {
  if (!Number.isInteger(angle) || angle < 0 || angle > 7) throw new Error('Choose a valid viewing angle.');
  const productMode = input.mode === 'garment-angles';
  const plans = input.garments.map(piece => {
    const target = productMode ? undefined : piece.angleImages?.[angle as 0|1|2|3|4|5|6|7];
    const back = !productMode && angle === 4 ? piece.backImage : undefined;
    return { piece, image: target || back || piece.image,
      imageAngle: target ? angle : back ? 4 : undefined,
      imageEstimated: target ? Boolean(piece.estimatedAngles) : undefined } as GarmentImagePlan;
  });
  let remaining = 10 - referenceCount - plans.length - Number(Boolean(input.inspirationImage)) - Number(!productMode);
  if (remaining < 0) throw new Error('Too many reference images for this outfit.');
  // Original product evidence takes priority over supplementary back views.
  for (const plan of plans) if (remaining && plan.image !== plan.piece.image) {
    plan.sourceImage = plan.piece.image; remaining--;
  }
  for (const plan of plans) if (remaining && plan.piece.backImage && plan.piece.backImage !== plan.image && plan.piece.backImage !== plan.sourceImage) {
    plan.backImage = plan.piece.backImage; remaining--;
  }
  return plans;
}
export async function prepareGenerationImages(input:GenerationInput,signal:AbortSignal,angle=0,existingReferences?:string[]):Promise<PreparedGenerationImages> {
  if(!input.garments.length&&input.mode!=='inspiration-try-on')throw new Error('Select at least one piece to generate an outfit.');
  if(input.garments.length>5)throw new Error('Choose up to five pieces for an outfit.');
  const productMode=input.mode==='garment-angles';
  const referenceLimit=Math.max(1,generationReferenceLimit(input.garments)-Number(Boolean(input.inspirationImage)));
  const photos=orderedReferencePhotos(input,referenceLimit);
  const video=input.references.find(asset=>asset.kind==='video');
  const referenceCount=productMode?0:video?referenceLimit:(photos.length||1);
  const plans=planGarmentImages(input,angle,referenceCount);
  // A fixed per-image budget lets every angle reuse the same identity frames.
  const budget=Math.floor(IMAGE_BUDGET/9);
  const references:string[]=existingReferences ? [...existingReferences] : [];
  if(existingReferences && existingReferences.length!==referenceCount) throw new Error('Reference preparation changed during generation.');
  if(!existingReferences && !productMode) {
    if(video)references.push(...await videoFrames(video,budget,signal,referenceLimit));
    else if(photos.length) {
      for(const reference of photos){const image=await loadImage(reference.url,signal);references.push(encodeCanvas(image,image.naturalWidth,image.naturalHeight,budget,signal))}
    } else {
      const image=await loadImage('/demo/person-reference.png',signal);
      references.push(encodeCanvas(image,313.5,610,budget,signal,{x:0,y:0,width:313.5,height:610}));
    }
  }
  const encode=async(url:string)=>{const image=await loadImage(url,signal);return encodeCanvas(image,image.naturalWidth,image.naturalHeight,budget,signal)};
  const garments:GenerationGarment[]=[];
  for(const plan of plans) {
    const piece=plan.piece;
    garments.push({id:piece.id,name:piece.name,category:piece.category,color:piece.color,material:piece.material,
      image:await encode(plan.image),imageAngle:plan.imageAngle,imageEstimated:plan.imageEstimated,
      sourceImage:plan.sourceImage?await encode(plan.sourceImage):undefined,
      backImage:plan.backImage?await encode(plan.backImage):undefined});
  }
  const inspirationImage=input.inspirationImage?await encode(input.inspirationImage):undefined;
  return {references,garments,inspirationImage};
}
export async function prepareContinuityImage(blob:Blob,signal:AbortSignal):Promise<string> {
  const url=URL.createObjectURL(blob);
  try {const image=await loadImage(url,signal);return encodeCanvas(image,image.naturalWidth,image.naturalHeight,CONTINUITY_BUDGET,signal)}
  finally {URL.revokeObjectURL(url)}
}

export async function prepareImageUrl(url:string,signal:AbortSignal):Promise<string> { const image=await loadImage(url,signal); return encodeCanvas(image,image.naturalWidth,image.naturalHeight,480*1024,signal); }
