import { describe, expect, test } from 'bun:test';
import { createGenerationStore } from '../src/lib/use-generation';
import { generationSignature, generationReferenceLimit, orderedReferencePhotos, type GenerationInput } from '../src/lib/prepare-generation-images';
import type { GenerationRequest } from '../src/lib/generation-types';

const input:GenerationInput={references:[],primaryId:null,garments:[{id:'tee',name:'Tee',category:'Tops',subtype:'T-shirts',color:'Blue',material:'Cotton',image:'/demo/blue-tee.png',source:'sample',size:'XL'}]};
const prepared={references:['data:image/jpeg;base64,reference'],garments:[{id:'tee',name:'Tee',category:'Tops',color:'Blue',material:'Cotton',image:'data:image/jpeg;base64,piece'}]};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const blob=()=>new Response(new Blob(['image'],{type:'image/png'}));
function deferred<T>() {let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done});return {promise,resolve}}
function fixture(handler?:(url:URL,init?:RequestInit)=>Promise<Response|undefined>) {
 const posts:GenerationRequest[]=[];const deleted:string[]=[];const revoked:string[]=[];let urlId=0;
 const store=createGenerationStore({
  fetch:(async(url,init)=>{
   const parsed=new URL(String(url),'http://localhost');
   if(init?.method==='DELETE'){deleted.push(parsed.searchParams.get('id')!);return json({id:deleted.at(-1),status:'canceled'})}
   if(init?.method==='POST')posts.push(JSON.parse(String(init.body)) as GenerationRequest);
   const custom=await handler?.(parsed,init);if(custom)return custom;
   if(init?.method==='POST')return json({id:`p${posts.length}`,status:'succeeded',hasOutput:true});
   if(parsed.searchParams.get('image'))return blob();
   if(parsed.searchParams.get('id'))return json({id:parsed.searchParams.get('id'),status:'succeeded',hasOutput:true});
   return json({configured:true,provider:'replicate',model:'bytedance/seedream-4'});
  }) as typeof fetch,
  prepare:async()=>prepared,
  continuity:async()=> 'data:image/jpeg;base64,continuity',
  createUrl:()=>`blob:generated-${++urlId}`,
  revokeUrl:url=>{revoked.push(url)},pollIntervalMs:0,
 });
 return {store,posts,deleted,revoked};
}

describe('real generation lifecycle without provider calls',()=>{
 test('creates exactly eight ordered views, reuses front continuity, caches, and releases URLs',async()=>{
  const {store,posts,revoked}=fixture();await store.refreshConfiguration();await store.generate(input);
  expect(posts.map(post=>post.angle)).toEqual([0,1,2,3,4,5,6,7]);expect(posts[0].continuityImage).toBeUndefined();expect(posts.slice(1).every(post=>post.continuityImage==='data:image/jpeg;base64,continuity')).toBe(true);
  expect(store.getSnapshot().phase).toBe('complete');expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(8);
  await store.generate(input);expect(posts).toHaveLength(8);store.dispose();expect(new Set(revoked).size).toBe(8);
 });
 test('front preview stops after one view; all resumes the same outfit without recreating front',async()=>{
  const saved:{key:string;angle:number}[]=[];
  const posts:GenerationRequest[]=[];
  const store=createGenerationStore({
   fetch:(async(url,init)=>{
    if(init?.method==='POST'){posts.push(JSON.parse(String(init.body)));return json({id:`scope-${posts.length}`,status:'succeeded'})}
    if(new URL(String(url),'http://localhost').searchParams.has('image'))return blob();
    return json({configured:true,provider:'replicate',model:'bytedance/seedream-4'});
   }) as typeof fetch,
   prepare:async()=>prepared,continuity:async()=>'data:image/jpeg;base64,continuity',
   createUrl:()=>`blob:scope-${posts.length}`,revokeUrl:()=>{},
   onFrame:(key,_ids,angle)=>saved.push({key,angle}),
  });
  await store.refreshConfiguration();await store.generate(input,'front');
  expect(posts.map(post=>post.angle)).toEqual([0]);
  expect(store.getSnapshot().phase).toBe('complete');
  expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(1);
  await store.generate(input,'front');expect(posts).toHaveLength(1);
  await store.generate(input,'all');
  expect(posts.map(post=>post.angle)).toEqual([0,1,2,3,4,5,6,7]);
  expect(posts.slice(1).every(post=>post.continuityImage==='data:image/jpeg;base64,continuity')).toBe(true);
  expect(new Set(saved.map(frame=>frame.key)).size).toBe(1);
  expect(saved.map(frame=>frame.angle)).toEqual([0,1,2,3,4,5,6,7]);
  expect(store.getSnapshot().phase).toBe('complete');
  await store.generate(input,'all');expect(posts).toHaveLength(8);store.dispose();
 });
 test('retries a successful prediction download without paying to recreate that view',async()=>{
  let failed=false;
  const {store,posts}=fixture(async(url)=>{if(url.searchParams.has('image')&&!failed){failed=true;return new Response('temporarily unavailable',{status:503})}});
  await store.refreshConfiguration();await store.generate(input);expect(store.getSnapshot().phase).toBe('failed');expect(posts).toHaveLength(1);
  await store.generate(input);expect(store.getSnapshot().phase).toBe('complete');expect(posts).toHaveLength(8);store.dispose();
 });
 test('late POST after cancellation is canceled and never shown',async()=>{
  const started=deferred<void>();const response=deferred<Response>();
  const {store,posts,deleted}=fixture(async(_url,init)=>{if(init?.method==='POST'){started.resolve();return response.promise}});
  await store.refreshConfiguration();const task=store.generate(input);await started.promise;store.cancel();response.resolve(json({id:'late',status:'processing'}));await task;
  expect(posts).toHaveLength(1);expect(deleted).toContain('late');expect(store.getSnapshot().phase).toBe('canceled');expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(0);store.dispose();
 });
 test('changing selection cancels active prediction and rejects a stale poll response',async()=>{
  const polling=deferred<void>();const pollResponse=deferred<Response>();
  const {store,deleted,posts}=fixture(async(url,init)=>{
   if(init?.method==='POST')return json({id:'in-flight',status:'processing'});
   if(url.searchParams.has('id')&&!url.searchParams.has('image')){polling.resolve();return pollResponse.promise}
  });
  await store.refreshConfiguration();const task=store.generate(input);await polling.promise;
  const next={...input,garments:[{...input.garments[0],color:'Black'}]};store.setInput(next);pollResponse.resolve(json({id:'in-flight',status:'succeeded',hasOutput:true}));await task;
  expect(deleted).toContain('in-flight');expect(posts).toHaveLength(1);expect(store.getSnapshot().signature).toBe(generationSignature(next));expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(0);store.dispose();
 });
 test('completed partial views survive cancellation and remaining jobs resume in order',async()=>{
  const started=deferred<void>();const response=deferred<Response>();let block=true;
  const {store,posts}=fixture(async(_url,init)=>{if(init?.method==='POST'&&JSON.parse(String(init.body)).angle===2&&block){block=false;started.resolve();return response.promise}});
  await store.refreshConfiguration();const task=store.generate(input);await started.promise;store.cancel();response.resolve(json({id:'canceled-third',status:'processing'}));await task;
  expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(2);await store.generate(input);
  expect(posts.map(post=>post.angle)).toEqual([0,1,2,2,3,4,5,6,7]);expect(store.getSnapshot().phase).toBe('complete');store.dispose();
 });
 test('unmount during image download releases prior images and ignores late image bytes',async()=>{
  const downloading=deferred<void>();const response=deferred<Response>();let downloads=0;
  const {store,posts,revoked}=fixture(async(url)=>{if(url.searchParams.has('image')&&++downloads===2){downloading.resolve();return response.promise}});
  await store.refreshConfiguration();const task=store.generate(input);await downloading.promise;store.dispose();response.resolve(blob());await task;
  expect(posts).toHaveLength(2);expect(revoked).toEqual(['blob:generated-1']);expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(0);
 });
 test('missing setup blocks paid requests',async()=>{
  const {store,posts}=fixture(async(url,init)=>{if(!init?.method&&!url.search)return json({configured:false,provider:'replicate',model:'bytedance/seedream-4'})});
  await store.refreshConfiguration();await store.generate(input);expect(posts).toHaveLength(0);expect(store.getSnapshot().error).toContain('not configured');store.dispose();
 });
 test('rejects an oversized encoded request before starting a paid prediction',async()=>{
  let posts=0;
  const store=createGenerationStore({fetch:(async(_url,init)=>{if(init?.method==='POST')posts++;return json({configured:true,provider:'replicate',model:'bytedance/seedream-4'})}) as typeof fetch,prepare:async()=>({...prepared,references:['data:image/jpeg;base64,'+'a'.repeat(4*1024*1024)]})});
  await store.refreshConfiguration();await store.generate(input);expect(posts).toBe(0);expect(store.getSnapshot().phase).toBe('failed');expect(store.getSnapshot().error).toContain('too large');store.dispose();
 });
 test('evicting old outfit caches revokes only their images and disposal releases the rest',async()=>{
  const {store,revoked}=fixture();await store.refreshConfiguration();
  for(const color of ['Blue','Black','Cream','Rust'])await store.generate({...input,garments:[{...input.garments[0],color}]});
  expect(revoked).toHaveLength(8);expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(8);store.dispose();expect(new Set(revoked).size).toBe(32);
 });
 test('size and primary-reference changes invalidate the signature; selected primary leads bounded photos',()=>{
  expect(generationSignature(input)).not.toBe(generationSignature({...input,garments:[{...input.garments[0],size:'L'}]}));
  const references=Array.from({length:7},(_,i)=>({id:`photo${i}`,url:`blob:${i}`,kind:'photo' as const,name:`Photo ${i}`,bytes:100,digest:`digest${i}`}));
  const withPhotos={...input,references,primaryId:'photo6'};
  expect(orderedReferencePhotos(withPhotos).map(asset=>asset.id)).toEqual(['photo6','photo0','photo1','photo2','photo3']);
  expect(generationSignature(withPhotos)).not.toBe(generationSignature({...withPhotos,primaryId:'photo1'}));
 });
});

 test('garment backs reserve input slots and invalidate cached images',()=>{
  const garments=Array.from({length:4},(_,index)=>({...input.garments[0],id:String(index),backImage:'/back.png'}));
  expect(generationReferenceLimit(garments)).toBe(1);
  expect(generationReferenceLimit(garments.map(({backImage,...piece})=>piece))).toBe(5);
  expect(generationSignature({...input,garments})).not.toBe(generationSignature({...input,garments:garments.map(piece=>({...piece,backImage:'/new.png'}))}));
 });

test('completed frames auto-save independently of cache lifetime, without duplicate saves on cache hits',async()=>{
 const {createDemoStore}=await import('../src/lib/useDemo');
 const revoked:string[]=[];let serial=0;let posts=0;
 const demo=createDemoStore(undefined,{createURL:()=>`blob:outfit-${++serial}`,revokeURL:url=>revoked.push(url)});
 demo.actions.loadSample();demo.actions.toggleGarment('blue-tee');
 const outfitInput={...input,garments:[{...input.garments[0],id:'blue-tee'}]};
 const store=createGenerationStore({
  fetch:(async(url,init)=>{const u=new URL(String(url),'http://localhost');if(init?.method==='POST'){posts++;return json({id:`saved-${posts}`,status:'succeeded'})}if(u.searchParams.has('image'))return blob();return json({configured:true,provider:'replicate',model:'bytedance/seedream-4'})}) as typeof fetch,
  prepare:async()=>prepared,continuity:async()=>'data:image/jpeg;base64,continuity',
  createUrl:()=>`blob:preview-${serial}`,revokeUrl:url=>revoked.push(url),
  onFrame:demo.actions.recordGeneratedFrame,
 });
 await store.refreshConfiguration();await store.generate(outfitInput);
 expect(demo.getSnapshot().looks).toHaveLength(1);
 expect(demo.getSnapshot().looks[0].frames?.map(frame=>frame.angle)).toEqual([0,1,2,3,4,5,6,7]);
 await store.generate(outfitInput);expect(posts).toBe(8);expect(demo.getSnapshot().looks).toHaveLength(1);
 store.dispose();expect(revoked.some(url=>url.startsWith('blob:outfit-'))).toBe(false);
 demo.actions.reset();expect(revoked.filter(url=>url.startsWith('blob:outfit-'))).toHaveLength(8);expect(demo.getSnapshot().looks).toHaveLength(0);
 demo.dispose();
});

test('garment mode generates exactly six non-source angles',async()=>{
 const {store,posts}=fixture();await store.refreshConfiguration();
 await store.generate({...input,mode:'garment-angles'});
 expect(posts.map(p=>p.angle)).toEqual([1,2,3,5,6,7]);
 expect(posts.every(p=>p.mode==='garment-angles')).toBe(true);
});
test('restored eight-view outfit never starts a paid request',async()=>{
 const {store,posts}=fixture();await store.refreshConfiguration();
 const frames=Array.from({length:8},(_,angle)=>({angle,url:`data:image/png;base64,saved${angle}`,mimeType:'image/png'}));
 store.restore(input,'persisted-key',frames);await store.generate(input);
 expect(posts).toHaveLength(0);expect(store.getSnapshot().frames.filter(Boolean)).toHaveLength(8);
});

test('target-angle references retain originals and fit five pieces plus identity and continuity',async()=>{
 const {planGarmentImages}=await import('../src/lib/prepare-generation-images');
 const garments=Array.from({length:5},(_,i)=>({...input.garments[0],id:String(i),image:`/original-${i}.jpg`,backImage:`/back-${i}.jpg`,angleImages:{2:`/right-${i}.jpg`},estimatedAngles:true}));
 const plans=planGarmentImages({...input,garments},2,1);
 expect(plans.map(plan=>plan.image)).toEqual(garments.map((_,i)=>`/right-${i}.jpg`));
 expect(plans.every(plan=>plan.imageAngle===2&&plan.imageEstimated)).toBe(true);
 expect(plans.filter(plan=>plan.sourceImage)).toHaveLength(3);
 expect(plans.every(plan=>!plan.backImage)).toBe(true);
 const count=plans.reduce((n,plan)=>n+1+Number(Boolean(plan.sourceImage))+Number(Boolean(plan.backImage)),0);
 expect(count+1+1).toBe(10);
 expect(generationReferenceLimit(garments)).toBe(4);
 expect(garments.every(piece=>piece.backImage)).toBe(true);
 const dense=planGarmentImages({...input,garments},2,4);
 expect(dense.every(plan=>!plan.sourceImage&&!plan.backImage)).toBe(true);
});

test('back target uses actual back and original evidence; product generation keeps its original pair',async()=>{
 const {planGarmentImages}=await import('../src/lib/prepare-generation-images');
 const garment={...input.garments[0],backImage:'/actual-back.jpg',angleImages:{2:'/estimated-right.jpg'},estimatedAngles:true};
 const back=planGarmentImages({...input,garments:[garment]},4,5)[0];
 expect(back.image).toBe('/actual-back.jpg');expect(back.imageAngle).toBe(4);expect(back.sourceImage).toBe(garment.image);expect(back.backImage).toBeUndefined();
 const product=planGarmentImages({...input,mode:'garment-angles',garments:[garment]},2,0)[0];
 expect(product.image).toBe(garment.image);expect(product.backImage).toBe('/actual-back.jpg');expect(product.sourceImage).toBeUndefined();
 const before=generationSignature({...input,garments:[garment]});
 const changed={...garment,angleImages:{2:'/new-right.jpg'}};
 expect(before).not.toBe(generationSignature({...input,garments:[changed]}));
 expect(generationSignature({...input,mode:'garment-angles',garments:[garment]})).toBe(generationSignature({...input,mode:'garment-angles',garments:[changed]}));
});

test('each paid angle receives its own prepared garment view and reuses identity preparation',async()=>{
 const requestedAngles:number[]=[];const existing:(string[]|undefined)[]=[];const posts:GenerationRequest[]=[];
 const store=createGenerationStore({
  prepare:async(_input,_signal,angle=0,refs)=>{requestedAngles.push(angle);existing.push(refs);return {...prepared,garments:prepared.garments.map(piece=>({...piece,image:`view-${angle}`,imageAngle:angle}))}},
  fetch:(async(url,init)=>{if(init?.method==='POST'){posts.push(JSON.parse(String(init.body)));return json({id:`angle-${posts.length}`,status:'succeeded'})}if(String(url).includes('image=1'))return blob();return json({configured:true,provider:'replicate',model:'bytedance/seedream-4'})}) as typeof fetch,
  continuity:async()=>'data:image/jpeg;base64,continuity',createUrl:()=>`blob:${posts.length}`,revokeUrl:()=>{},
 });
 await store.refreshConfiguration();await store.generate(input);
 expect(requestedAngles).toEqual([0,1,2,3,4,5,6,7]);
 expect(posts.map(post=>post.garments[0].image)).toEqual(requestedAngles.map(angle=>`view-${angle}`));
 expect(existing[0]).toBeUndefined();expect(existing.slice(1).every(refs=>refs===prepared.references)).toBe(true);
 await store.generate(input);expect(requestedAngles).toHaveLength(8);store.dispose();
});
