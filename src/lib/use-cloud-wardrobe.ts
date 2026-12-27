import { useCallback, useEffect, useRef, useState } from 'react';
import type { DemoState } from './demo-types';
import { loadLocalValue, saveLocalValue } from './local-persistence';
import type { useDemo } from './useDemo';
import { CloudConflictError, CloudRequestError, CloudWardrobeClient, cloudDocumentSignature, cloudComparableDocument, mergeCloudDocuments, prepareCloudDocument, renderCloudSnapshot, type CloudDocument, type CloudSnapshot } from './wardrobe-cloud';

type Demo=ReturnType<typeof useDemo>;
type Connection={scope:string;userId:string;api:string;getToken:()=>Promise<string>};
const empty=():CloudDocument=>({garments:[],looks:[]});
const documentOf=(demo:Pick<DemoState,'garments'|'looks'|'fitData'>):CloudDocument=>({garments:demo.garments,looks:demo.looks,...(demo.fitData !== undefined ? {fitData:demo.fitData} : {})});
export function useCloudWardrobe(demo:Demo,connection?:Connection){
 const latest=useRef(demo);latest.current=demo;
 const connectionRef=useRef(connection);connectionRef.current=connection;
 const [status,setStatus]=useState('Opening private cloud wardrobe…'),[phase,setPhase]=useState<'loading'|'synced'|'pending'|'syncing'|'conflict'|'error'>('loading');
 const [localSource,setLocalSource]=useState<DemoState|null>(null);
 const [localSourceError,setLocalSourceError]=useState('');
 const assets=useRef(new Map<string,string>(Object.entries(demo.cloudSync?.sourceAssets??{})));
 const retainAssets=useCallback((document:CloudDocument)=>{
  const strings=new Set<string>();const collect=(item:unknown)=>{if(typeof item==='string')strings.add(item);else if(Array.isArray(item))item.forEach(collect);else if(item&&typeof item==='object')Object.values(item).forEach(collect);};collect(document);
  for(const url of assets.current.keys())if(!strings.has(url))assets.current.delete(url);
  return Object.fromEntries(assets.current);
 },[]);
 const trigger=useRef<()=>void>(()=>{});
 const conflict=useRef<CloudSnapshot|null>(null);
 const control=useRef<AbortController|null>(null);
 const resolving=useRef(false);
 let signature='';
 try{signature=cloudDocumentSignature(cloudComparableDocument(documentOf(demo),new Map([...assets.current,...Object.entries(demo.cloudSync?.sourceAssets??{})])));}catch{signature=cloudDocumentSignature(documentOf(demo));}
 useEffect(()=>{
  if(!connection||!demo.libraryReady)return;
  for(const [url,asset] of Object.entries(latest.current.cloudSync?.sourceAssets??{}))assets.current.set(url,asset);
  const abort=new AbortController();control.current=abort;
  const client=new CloudWardrobeClient({baseUrl:connection.api,getToken:()=>connectionRef.current!.getToken()});
  let running=false,again=false;
  const apply=(snapshot:CloudSnapshot,document:CloudDocument)=>{
   const rendered=renderCloudSnapshot({...snapshot,document});
   for(const [url,asset] of rendered.sourceAssets)assets.current.set(url,asset);
   latest.current.applyCloudLibrary(rendered.document??empty(),{revision:snapshot.revision,base:snapshot.document??empty(),sourceAssets:retainAssets(rendered.document??empty())});
  };
  const sync=async()=>{
   if(abort.signal.aborted||resolving.current)return;
   if(running){again=true;return;}
   if(conflict.current)return;
   if(!navigator.onLine){setPhase('pending');setStatus('Offline. Changes stay on this device and will sync when connected.');return;}
   running=true;setPhase('syncing');setStatus('Syncing your private wardrobe…');
   try{
    const remote=await client.get(abort.signal);
    const before=documentOf(latest.current);
    const prepared=await prepareCloudDocument(before,{upload:(blob,hash,signal)=>client.upload(blob,hash,signal),sourceAssets:assets.current,signal:abort.signal,progress:(done,total)=>{if(!abort.signal.aborted)setStatus(`Uploading garment images: ${done} of ${total}`);}});
    const base=latest.current.cloudSync?.base??empty();
    let merged:CloudDocument;
    try{merged=mergeCloudDocuments(base,prepared,remote.document??empty());}catch(reason){if(reason instanceof CloudConflictError)conflict.current=remote;throw reason;}
    const changed=cloudDocumentSignature(merged)!==cloudDocumentSignature(remote.document??empty());
    const saved=changed?await client.push(remote.revision,merged,abort.signal):remote;
    abort.signal.throwIfAborted();
    const now=cloudComparableDocument(documentOf(latest.current),assets.current);
    // Keep edits made while uploads or the cloud write were in flight.
    let next:CloudDocument;
    try{next=mergeCloudDocuments(prepared,now,saved.document??empty());}catch(reason){if(reason instanceof CloudConflictError)conflict.current=saved;throw reason;}
    apply(saved,next);setPhase('synced');setStatus('Synced across your devices.');
   }catch(reason){
    if(abort.signal.aborted)return;
    if(reason instanceof CloudRequestError&&reason.status===409){again=true;setPhase('pending');setStatus('Another device saved changes. Reconciling…');}
    else{latest.current.applyCloudLibrary(documentOf(latest.current),{revision:latest.current.cloudSync?.revision??0,base:latest.current.cloudSync?.base??empty(),sourceAssets:retainAssets(documentOf(latest.current))});setPhase(reason instanceof CloudConflictError?'conflict':'error');setStatus(reason instanceof Error?reason.message:'Cloud sync is unavailable. Changes stay on this device.');}
   }finally{running=false;if(again&&!abort.signal.aborted){again=false;setTimeout(()=>void sync(),1000);}}
  };
  trigger.current=()=>void sync();
  void sync();
  const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void sync();},30000);
  const wake=()=>{if(document.visibilityState==='visible')void sync();};
  window.addEventListener('online',sync);window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
  return()=>{abort.abort();window.clearInterval(timer);window.removeEventListener('online',sync);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);trigger.current=()=>{};};
 },[connection,demo.libraryReady,retainAssets]);
 useEffect(()=>{if(!signature||!connection||!demo.libraryReady)return;const timer=window.setTimeout(()=>trigger.current(),900);return()=>window.clearTimeout(timer);},[signature,connection,demo.libraryReady]);
 useEffect(()=>{
  if(!connection)return;let active=true;let urls:string[]=[];
  void loadLocalValue<DemoState>('wardrobe-my-closet').then(source=>{urls=source?.urls??[];if(active)setLocalSource(source?.value??null);else urls.forEach(URL.revokeObjectURL);}).catch(()=>{if(active)setLocalSourceError('This laptop’s local collection could not be opened for import. Your cloud library is separate.');});
  return()=>{active=false;urls.forEach(URL.revokeObjectURL);};
 },[connection]);
 const importLocal=()=>{
  if(!localSource||!connection)return;
  if(!window.confirm(`Import ${localSource.garments.length} local pieces and ${localSource.looks.length} saved fits into this signed-in cloud account? Garment images are uploaded to Google Cloud. Original recording frames and videos stay local. Your laptop copy is kept.`))return;
  const current=documentOf(latest.current),base=latest.current.cloudSync?.base??empty();
  try{
   const combined=mergeCloudDocuments(empty(),documentOf(localSource),current);
   latest.current.applyCloudLibrary(combined,{revision:latest.current.cloudSync?.revision??0,base,sourceAssets:retainAssets(combined)});
   setPhase('pending');setStatus('Local collection is queued for private cloud import.');
  }catch(reason){setPhase('error');setStatus(reason instanceof Error?reason.message:'The collections could not be combined.');}
 };
 const resolve=async(choice:'local'|'cloud')=>{
  if(!connection||!conflict.current)return;
  if(!window.confirm(choice==='local'?'Keep this device’s version of conflicting details in the cloud? The other version will be kept locally for recovery.':'Use the cloud version of conflicting details? This device’s pending version will be kept locally for recovery.'))return;
  const client=new CloudWardrobeClient({baseUrl:connection.api,getToken:connection.getToken});resolving.current=true;
  try{
   const remote=await client.get(control.current?.signal);
   await saveLocalValue(`${latest.current.libraryStorageKey}:conflict:${Date.now()}`,{local:{...documentOf(latest.current),cloudSync:latest.current.cloudSync},remote});
   const local=await prepareCloudDocument(documentOf(latest.current),{upload:(blob,hash,signal)=>client.upload(blob,hash,signal),sourceAssets:assets.current,signal:control.current?.signal});
   const combined=mergeCloudDocuments(latest.current.cloudSync?.base??empty(),local,remote.document??empty(),choice==='local'?'local':'remote');
   const saved=await client.push(remote.revision,combined,control.current?.signal);
   control.current?.signal.throwIfAborted();
   const current=cloudComparableDocument(documentOf(latest.current),assets.current);
   const rendered=renderCloudSnapshot({...saved,document:mergeCloudDocuments(local,current,saved.document??empty())});
   for(const [url,asset] of rendered.sourceAssets)assets.current.set(url,asset);
   latest.current.applyCloudLibrary(rendered.document??empty(),{revision:saved.revision,base:saved.document??empty(),sourceAssets:retainAssets(rendered.document??empty())});
   conflict.current=null;setPhase('synced');setStatus('Conflict resolved. Your wardrobe is synced.');
  }catch(reason){setPhase('conflict');setStatus(reason instanceof Error?reason.message:'Could not resolve the sync conflict. Try again.');}
  finally{resolving.current=false;}
 };
 return {enabled:Boolean(connection),status,phase,localSource,localSourceError,importLocal,retry:()=>trigger.current(),resolve};
}
