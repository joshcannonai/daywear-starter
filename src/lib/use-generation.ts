import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { GenerationConfiguration, GenerationRequest, GenerationResult } from './generation-types';
import { generationSignature, MAX_GENERATION_REQUEST_BYTES, prepareContinuityImage, prepareGenerationImages, type GenerationInput, type PreparedGenerationImages } from './prepare-generation-images';

export type GeneratedFrame = { angle:number; url:string; mimeType:string };
export type GenerationScope = 'front'|'all';
export type GenerationPhase = 'idle'|'preparing'|'generating'|'complete'|'canceled'|'failed';
export type GenerationState = {
  signature:string; phase:GenerationPhase; frames:(GeneratedFrame|null)[]; activeAngle:number|null;
  error:string|null; configuration:GenerationConfiguration|null; configurationLoading:boolean; configurationError:string|null;
};
type Dependencies = {
  fetch:typeof fetch;
  prepare:(input:GenerationInput,signal:AbortSignal,angle?:number,existingReferences?:string[])=>Promise<PreparedGenerationImages>;
  continuity:(blob:Blob,signal:AbortSignal)=>Promise<string>;
  createUrl:(blob:Blob)=>string;
  revokeUrl:(url:string)=>void;
  pollIntervalMs:number;
  maximumPolls:number;
  onFrame:(key:string,itemIds:string[],angle:number,blob:Blob)=>void;
};
type CacheEntry = {outfitKey:string;frames:(GeneratedFrame|null)[];completedIds:(string|null)[];continuity?:string};
type ActiveRun = {epoch:number;signature:string;abort:AbortController;predictionId:string|null};
const emptyFrames=()=>Array<GeneratedFrame|null>(8).fill(null);
const readyCount=(frames:(GeneratedFrame|null)[])=>frames.filter(Boolean).length;
const messageOf=(error:unknown)=>error instanceof Error?error.message:'Generation could not finish. Try again.';
async function responseJson<T>(response:Response):Promise<T> {
  let body:unknown;
  try {body=await response.json()} catch {throw new Error('The generation service returned an unreadable response. Try again.')}
  if(!response.ok)throw new Error(typeof body==='object'&&body&&'error' in body&&typeof body.error==='string'?body.error.slice(0,300):`Generation request failed (${response.status}).`);
  return body as T;
}
function wait(ms:number,signal:AbortSignal) {
  if(signal.aborted)return Promise.reject(new DOMException('Canceled','AbortError'));
  return new Promise<void>((resolve,reject)=>{
    const done=()=>{signal.removeEventListener('abort',cancel);resolve()};
    const timer=setTimeout(done,ms);
    const cancel=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);reject(new DOMException('Canceled','AbortError'))};
    signal.addEventListener('abort',cancel,{once:true});
  });
}

/** Owns provider jobs and object URLs for this fitting-room mount; no credentials or photos persist. */
export function createGenerationStore(overrides:Partial<Dependencies>={}) {
  const deps:Dependencies={fetch:(...args)=>fetch(...args),prepare:prepareGenerationImages,continuity:prepareContinuityImage,createUrl:blob=>URL.createObjectURL(blob),revokeUrl:url=>URL.revokeObjectURL(url),pollIntervalMs:2000,maximumPolls:150,onFrame:()=>{},...overrides};
  let state:GenerationState={signature:'',phase:'idle',frames:emptyFrames(),activeAngle:null,error:null,configuration:null,configurationLoading:false,configurationError:null};
  let epoch=0;
  let active:ActiveRun|null=null;
  let configurationEpoch=0;
  let configurationAbort:AbortController|null=null;
  const listeners=new Set<()=>void>();
  const cache=new Map<string,CacheEntry>();
  const ownedUrls=new Set<string>();
  const update=(patch:Partial<GenerationState>)=>{state={...state,...patch};listeners.forEach(listener=>listener())};
  const releaseUnused=()=>{
    const retained=new Set([...state.frames,...[...cache.values()].flatMap(entry=>entry.frames)].flatMap(frame=>frame?[frame.url]:[]));
    for(const url of ownedUrls)if(!retained.has(url)){deps.revokeUrl(url);ownedUrls.delete(url)}
  };
  const remember=(signature:string,entry:CacheEntry)=>{cache.delete(signature);cache.set(signature,entry);while(cache.size>3)cache.delete(cache.keys().next().value!)};
  const isCurrent=(run:ActiveRun)=>active===run&&run.epoch===epoch&&!run.abort.signal.aborted;
  const cancelProvider=async(id:string)=>{
    const response=await deps.fetch(`/api/try-on?id=${encodeURIComponent(id)}`,{method:'DELETE',keepalive:true});
    if(!response.ok)throw new Error('Views stopped, but the current provider request could not be canceled.');
  };
  const stopRun=(reportFailure=false)=>{
    const run=active;active=null;epoch++;
    if(run){run.abort.abort();if(run.predictionId)void cancelProvider(run.predictionId).catch(error=>{if(reportFailure&&state.signature===run.signature&&state.phase==='canceled')update({error:messageOf(error)})})}
  };
  const setInput=(input:GenerationInput)=>{
    const signature=generationSignature(input);if(signature===state.signature)return;
    stopRun();
    const entry=cache.get(signature);
    if(entry)remember(signature,entry);
    update({signature,frames:entry?[...entry.frames]:emptyFrames(),phase:entry&&readyCount(entry.frames)===8?'complete':'idle',activeAngle:null,error:null});
    releaseUnused();
  };
  const restore=(input:GenerationInput,key:string,frames:GeneratedFrame[])=>{
    setInput(input); if(active||!frames.length)return;
    const signature=generationSignature(input); const existing=cache.get(signature);
    if(existing&&readyCount(existing.frames)>=frames.length)return;
    const restored=emptyFrames();for(const frame of frames)if(frame.angle>=0&&frame.angle<8)restored[frame.angle]=frame;
    remember(signature,{outfitKey:key,frames:restored,completedIds:Array(8).fill(null)});
    update({frames:[...restored],phase:readyCount(restored)===8?'complete':'idle'});
  };
  const refreshConfiguration=async()=>{
    configurationAbort?.abort();const abort=new AbortController();configurationAbort=abort;const request=++configurationEpoch;
    const timeout=setTimeout(()=>abort.abort(),12000);
    update({configurationLoading:true,configurationError:null});
    try {
      const config=await responseJson<GenerationConfiguration>(await deps.fetch('/api/try-on',{signal:abort.signal}));
      if(request!==configurationEpoch)return;
      if(typeof config.configured!=='boolean')throw new Error('The generation service is unavailable.');
      update({configuration:config,configurationLoading:false});
    } catch(error) {if(request===configurationEpoch)update({configuration:null,configurationLoading:false,configurationError:abort.signal.aborted?'The generation service took too long to respond.':messageOf(error)})}
    finally {clearTimeout(timeout)}
  };
  const generate=async(input:GenerationInput,scope:GenerationScope='all')=>{
    setInput(input);
    if(active)return;
    if(!state.configuration?.configured){update({error:state.configuration?.disabledReason ?? 'The image API is not configured yet.'});return}
    if(!input.garments.length&&input.mode!=='inspiration-try-on'){update({error:'Select at least one piece.'});return}
    const signature=generationSignature(input);
    const entry:CacheEntry=cache.get(signature)||{outfitKey:crypto.randomUUID(),frames:emptyFrames(),completedIds:Array<string|null>(8).fill(null)};
    const targetAngles=input.mode==='garment-angles'?[1,2,3,5,6,7]:scope==='front'?[0]:[0,1,2,3,4,5,6,7];
    if(targetAngles.every(angle=>entry.frames[angle])){update({phase:'complete',frames:[...entry.frames],activeAngle:null,error:null});return}
    stopRun();
    const run:ActiveRun={epoch:++epoch,signature,abort:new AbortController(),predictionId:null};active=run;
    update({phase:'preparing',error:null,activeAngle:null,frames:[...entry.frames]});
    remember(signature,entry);
    try {
      let preparedReferences:string[]|undefined;
      if(entry.frames[0]&&!entry.continuity){const response=await deps.fetch(entry.frames[0].url,{signal:run.abort.signal});if(!response.ok)throw new Error('Saved front image could not be loaded.');entry.continuity=await deps.continuity(await response.blob(),run.abort.signal);}

      for(const angle of targetAngles) {
        if(entry.frames[angle])continue;
        if(!isCurrent(run))return;
        update({phase:'generating',activeAngle:angle});
        let predictionId=entry.completedIds[angle];
        if(!predictionId) {
          update({phase:'preparing',activeAngle:angle});
          const prepared=await deps.prepare(input,run.abort.signal,angle,preparedReferences);if(!isCurrent(run))return;
          preparedReferences=prepared.references;
          update({phase:'generating',activeAngle:angle});
          const request:GenerationRequest={mode:input.mode,inspirationImage:prepared.inspirationImage,angle,references:prepared.references,garments:prepared.garments,...(angle>0&&entry.continuity?{continuityImage:entry.continuity}:{})};
          if(angle>0&&!entry.continuity&&input.mode!=='garment-angles')throw new Error('The front view is required before generating more angles.');
          const body=JSON.stringify(request);
          if(new TextEncoder().encode(body).byteLength>MAX_GENERATION_REQUEST_BYTES)throw new Error('The prepared images are too large. Use fewer reference photos.');
          // Keep POST alive after cancellation so its eventual prediction id can still be canceled.
          const created=await responseJson<GenerationResult>(await deps.fetch('/api/try-on',{method:'POST',headers:{'Content-Type':'application/json'},body}));
          if(!created.id)throw new Error('The generation service did not return a request identifier.');
          if(!isCurrent(run)){void cancelProvider(created.id).catch(()=>{});return}
          run.predictionId=created.id;
          let result=created;
          for(let poll=0;result.status==='starting'||result.status==='processing';poll++) {
            if(poll>=deps.maximumPolls)throw new Error('This view took too long to generate. Retry to continue from completed views.');
            await wait(deps.pollIntervalMs,run.abort.signal);if(!isCurrent(run))return;
            result=await responseJson<GenerationResult>(await deps.fetch(`/api/try-on?id=${encodeURIComponent(created.id)}`,{signal:run.abort.signal}));
          }
          if(!isCurrent(run))return;
          if(result.status!=='succeeded')throw new Error(result.error|| (result.status==='canceled'?'The provider canceled this view. Retry to continue.':'This view could not be generated. Retry to continue.'));
          predictionId=created.id;
          entry.completedIds[angle]=predictionId;
          run.predictionId=null;
          remember(signature,entry);
        }
        const imageResponse=await deps.fetch(`/api/try-on?id=${encodeURIComponent(predictionId)}&image=1`,{signal:run.abort.signal});
        if(!imageResponse.ok) {
          if(imageResponse.status===404||imageResponse.status===410) {
            entry.completedIds[angle]=null;
            throw new Error('This saved view expired. Retry to generate that angle again.');
          }
          throw new Error('The generated image could not be downloaded. Retry to retrieve it without generating it again.');
        }
        const blob=await imageResponse.blob();if(!isCurrent(run))return;
        if(!blob.size||blob.size>15*1024*1024||!blob.type.startsWith('image/'))throw new Error('The provider returned an invalid image.');
        const continuity=angle===0?await deps.continuity(blob,run.abort.signal):undefined;
        if(!isCurrent(run))return;
        if(continuity&&continuity.length>500*1024)throw new Error('The front view is too large to use for the remaining angles.');
        const url=deps.createUrl(blob);ownedUrls.add(url);
        entry.frames=[...entry.frames];entry.frames[angle]={angle,url,mimeType:blob.type};
        if(continuity)entry.continuity=continuity;
        remember(signature,entry);run.predictionId=null;
        deps.onFrame(entry.outfitKey,input.garments.map(piece=>piece.id),angle,blob);
        update({frames:[...entry.frames]});releaseUnused();
      }
      if(isCurrent(run)){active=null;update({phase:'complete',activeAngle:null,error:null})}
    } catch(error) {
      if(!isCurrent(run))return;
      const id=run.predictionId;active=null;run.abort.abort();
      if(id)void cancelProvider(id).catch(()=>{});
      update({phase:'failed',activeAngle:null,error:messageOf(error)});
    }
  };
  const cancel=()=>{stopRun(true);update({phase:'canceled',activeAngle:null,error:null})};
  const dispose=()=>{
    stopRun();configurationEpoch++;configurationAbort?.abort();cache.clear();
    for(const url of ownedUrls)deps.revokeUrl(url);ownedUrls.clear();
    // StrictMode may reconnect this store after cleanup; no revoked output remains in its snapshot.
    state={...state,frames:emptyFrames(),phase:'idle',activeAngle:null,configurationLoading:false};
  };
  return {getSnapshot:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},setInput,restore,refreshConfiguration,generate,cancel,dispose};
}

export function useGeneration(input:GenerationInput, onFrame?:Dependencies['onFrame'], saved?:{key:string;frames:GeneratedFrame[]}) {
  const onFrameRef=useRef(onFrame);onFrameRef.current=onFrame;
  const storeRef=useRef<ReturnType<typeof createGenerationStore>|null>(null);
  if(!storeRef.current)storeRef.current=createGenerationStore({onFrame:(...args)=>onFrameRef.current?.(...args)});
  const store=storeRef.current;
  const snapshot=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot);
  const signature=generationSignature(input);
  useLayoutEffect(()=>{store.setInput(input)},[store,signature]);
  useLayoutEffect(()=>{if(saved)store.restore(input,saved.key,saved.frames)},[store,signature,saved?.key,saved?.frames.length]);
  useEffect(()=>{void store.refreshConfiguration();return()=>store.dispose()},[store]);
  const current=snapshot.signature===signature?snapshot:{...snapshot,signature,frames:emptyFrames(),phase:'idle' as const,activeAngle:null,error:null};
  return {...current,generate:(scope:GenerationScope='front')=>store.generate(input,scope),cancel:store.cancel,refreshConfiguration:store.refreshConfiguration};
}
