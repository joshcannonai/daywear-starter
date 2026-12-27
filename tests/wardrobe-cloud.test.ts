import {expect,test} from 'bun:test';
import type {Garment} from '../src/lib/demo-types';
import {CloudConflictError,CloudRequestError,CloudWardrobeClient,mergeCloudDocuments,prepareCloudDocument,renderCloudSnapshot} from '../src/lib/wardrobe-cloud';
import {cloudImageDimensions} from '../src/lib/wardrobe-image';
const piece:Garment={id:'shirt',name:'Shirt',category:'Tops',subtype:'Tee',color:'Blue',material:'Cotton',source:'video',image:'/prepared.png',backImage:'/raw-back.jpg',angleImages:{1:'/angle.png',4:'/raw-back.jpg'},estimatedAngles:true,videoEvidence:{recording:'Recording',frontSeconds:1,preparedViews:['front'],originalImages:{front:'/raw-front.jpg',back:'/raw-back.jpg'}}};
test('cloud copies retain aspect ratio without enlarging small images',()=>{
 expect(cloudImageDimensions(2048,1024)).toEqual({width:1600,height:800});
 expect(cloudImageDimensions(1000,2000)).toEqual({width:800,height:1600});
 expect(cloudImageDimensions(512,512)).toEqual({width:512,height:512});
});
test('migration hashes the optimized bytes and leaves the original source untouched',async()=>{
 const source=new Blob(['original-image-bytes'],{type:'image/png'});
 const optimized=new Blob(['smaller'],{type:'image/webp'});
 let uploaded:Blob|undefined;
 const expectedHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await optimized.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
 const result=await prepareCloudDocument({garments:[piece],looks:[{id:'fit',name:'Saved',itemIds:['shirt'],createdAt:'2026-10-31',angle:0,frames:[{angle:0,url:'/prepared.png',mimeType:'image/png'}]}]},{readBlob:async()=>source,optimizeBlob:async()=>optimized,upload:async(blob,hash)=>{uploaded=blob;expect(hash).toBe(expectedHash);return `asset:${hash}`}});
 expect(uploaded).toBe(optimized);expect(result.garments[0].image).toBe(`asset:${expectedHash}`);expect(result.looks[0].frames?.[0]).toEqual({angle:0,url:`asset:${expectedHash}`,mimeType:'image/webp'});expect(await source.text()).toBe('original-image-bytes');expect(piece.image).toBe('/prepared.png');
});
test('migration retains source bytes if an encoder makes a larger or unsupported copy',async()=>{
 const source=new Blob(['original'],{type:'image/png'});
 for(const optimized of [new Blob(['larger-encoded-image'],{type:'image/webp'}),new Blob(['tiny'],{type:'text/plain'})]){
  await prepareCloudDocument({garments:[piece],looks:[]},{readBlob:async()=>source,optimizeBlob:async()=>optimized,upload:async(blob,hash)=>{expect(blob).toBe(source);return `asset:${hash}`}});
 }
});
test('cloud sync recognizes supported photos stored without a media type', async () => {
 const avif = new Uint8Array([0, 0, 0, 20, ...new TextEncoder().encode('ftypmif1'), 0, 0, 0, 0, ...new TextEncoder().encode('avif')]);
 const samples = [
  [avif, 'image/avif'],
  [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
 ] as const;
 const document = { garments: [{ ...piece, source: 'photo' as const, image: 'blob:upload', angleImages: undefined, backImage: undefined, videoEvidence: undefined }], looks: [] };
 for (const [bytes, type] of samples) {
  const source = new Blob([bytes], { type: 'application/octet-stream' });
  const normalized = await prepareCloudDocument(document, {
   readBlob: async () => source,
   optimizeBlob: async image => image,
   upload: async (image, hash) => {
    expect(image.type).toBe(type);
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
    return `asset:${hash}`;
   },
  });
  expect(normalized.garments[0].image).toMatch(/^asset:[a-f0-9]{64}$/);
  expect(source.type).toBe('application/octet-stream');
 }
 let uploaded = false;
 await expect(prepareCloudDocument(document, {
  readBlob: async () => new Blob(['not a photo']),
  upload: async () => { uploaded = true; return ''; },
 })).rejects.toThrow('Unsupported wardrobe image.');
 expect(uploaded).toBe(false);
});
test('migration excludes original evidence, deduplicates bytes, preserves fit metadata and bounds fetches',async()=>{
 const reads:string[]=[];let uploads=0,active=0,max=0;
 const document=await prepareCloudDocument({garments:[piece],looks:[{id:'fit',name:'Daily',itemIds:['shirt'],createdAt:'2026-10-30',angle:0,pieces:[piece],note:'Keep',favorite:true}]},{readBlob:async url=>{reads.push(url);active++;max=Math.max(max,active);await Promise.resolve();active--;return new Blob(['identical bytes'],{type:'image/png'})},upload:async(_blob,hash)=>{uploads++;return `asset:${hash}`}});
 expect(reads.sort()).toEqual(['/angle.png','/prepared.png']);expect(max).toBeLessThanOrEqual(3);expect(uploads).toBe(1);
 expect(document.garments[0].backImage).toBeUndefined();expect(document.garments[0].videoEvidence?.originalImages).toBeUndefined();expect(document.garments[0].angleImages?.[4]).toBeUndefined();expect(document.looks[0]).toMatchObject({note:'Keep',favorite:true});
 const hash=document.garments[0].image.slice(6);const rendered=renderCloudSnapshot({revision:1,document,media:{[hash]:{full:'https://private/full',thumbnail:'https://private/thumb'}}});
 expect(rendered.document?.garments[0].image).toBe('https://private/full');
 const again=await prepareCloudDocument(rendered.document!,{sourceAssets:rendered.sourceAssets,upload:async()=>{throw new Error('No reupload')}});expect(again).toEqual(document);
});
test('unsafe unprepared video front blocks migration before upload',async()=>{
 await expect(prepareCloudDocument({garments:[{...piece,videoEvidence:{recording:'Raw',frontSeconds:1}}],looks:[]},{upload:async()=>{throw new Error('Should not upload')}})).rejects.toThrow('garment-only');
});
test('transport rejects expired, unauthorized and stale writes without leaking provider bodies',async()=>{
 for(const status of [401,403,409,500]){
  const client=new CloudWardrobeClient({baseUrl:'https://api.example',getToken:async()=> 'secret',fetcher:async()=>new Response('private provider details',{status})});
  try{await client.get();throw new Error('Expected failure')}catch(error){expect(error).toBeInstanceOf(CloudRequestError);expect((error as CloudRequestError).status).toBe(status);expect((error as Error).message).not.toContain('private provider');}
 }
});
test('account switch abort during token refresh never sends the old request',async()=>{
 const controller=new AbortController();let calls=0;
 const client=new CloudWardrobeClient({baseUrl:'https://api.example',getToken:async()=>{controller.abort();return 'old-token'},fetcher:async()=>{calls++;return Response.json({})}});
 await expect(client.get(controller.signal)).rejects.toThrow();expect(calls).toBe(0);
});
test('three-way merge combines independent edits and deletions without resurrecting pieces',()=>{
 const base={garments:[piece],looks:[]};
 expect(mergeCloudDocuments(base,{garments:[{...piece,size:'XL'}],looks:[]},{garments:[{...piece,material:'Linen'}],looks:[]}).garments[0]).toMatchObject({size:'XL',material:'Linen'});
 expect(mergeCloudDocuments(base,{garments:[],looks:[]},base).garments).toEqual([]);
 expect(()=>mergeCloudDocuments(base,{garments:[],looks:[]},{garments:[{...piece,size:'XL'}],looks:[]})).toThrow(CloudConflictError);
 expect(()=>mergeCloudDocuments(base,{garments:[{...piece,size:'XL'}],looks:[]},{garments:[{...piece,size:'L'}],looks:[]})).toThrow(CloudConflictError);
 expect(()=>mergeCloudDocuments(base,{garments:[piece,piece],looks:[]},base)).toThrow('Duplicate');
});
test('offline upload failure preserves caller data and successful asset receipts for retry',async()=>{
 const original=structuredClone(piece);const cache=new Map<string,string>();
 await expect(prepareCloudDocument({garments:[piece],looks:[]},{sourceAssets:cache,readBlob:async()=>new Blob(['bytes'],{type:'image/png'}),upload:async()=>{throw new Error('Offline')}})).rejects.toThrow('Offline');expect(piece).toEqual(original);
});

test('in-flight UI edits remain comparable while unknown new images wait for upload',async()=>{
 const {cloudComparableDocument}=await import('../src/lib/wardrobe-cloud');
 const asset=`asset:${'a'.repeat(64)}`;
 const submitted={garments:[{...piece,image:asset,backImage:undefined,angleImages:{},videoEvidence:undefined}],looks:[]};
 const current={garments:[{...submitted.garments[0],image:'https://private/signed',size:'XXL',thumbnailImage:'https://private/thumb'},{...submitted.garments[0],id:'new',image:'blob:new-upload'}],looks:[]};
 const comparable=cloudComparableDocument(current,new Map([['https://private/signed',asset]]));
 expect(comparable.garments[0].image).toBe(asset);expect(comparable.garments[1].image).toBe('blob:new-upload');expect(comparable.garments[0]).not.toHaveProperty('thumbnailImage');
 const merged=mergeCloudDocuments(submitted,comparable,submitted);expect(merged.garments[0].size).toBe('XXL');expect(merged.garments[1].id).toBe('new');
});

test('conflict preferences resolve only conflicting values and retain independent changes on both devices',()=>{
 const base={garments:[piece],looks:[]};
 const fit={id:'remote-fit',name:'Remote fit',itemIds:['shirt'],createdAt:'2026-10-30',angle:0};
 const local={garments:[{...piece,color:'Red'},{...piece,id:'new-layer',category:'Layers' as const}],looks:[]};
 const remote={garments:[{...piece,color:'Green',material:'Linen'}],looks:[fit]};
 const keepLocal=mergeCloudDocuments(base,local,remote,'local');
 expect(keepLocal.garments[0]).toMatchObject({color:'Red',material:'Linen'});expect(keepLocal.looks).toEqual([fit]);expect(keepLocal.garments.some(item=>item.id==='new-layer')).toBe(true);
 const keepRemote=mergeCloudDocuments(base,local,remote,'remote');
 expect(keepRemote.garments[0]).toMatchObject({color:'Green',material:'Linen'});expect(keepRemote.garments.some(item=>item.id==='new-layer')).toBe(true);expect(keepRemote.looks).toEqual([fit]);
 const deletion={garments:[],looks:[]};
 expect(mergeCloudDocuments(base,deletion,remote,'local').garments).toEqual([]);
 expect(mergeCloudDocuments(base,deletion,remote,'remote').garments[0].color).toBe('Green');
});

test('transport invokes fetch without binding it to the client instance',async()=>{
 let receiver:unknown='not-called';
 const client=new CloudWardrobeClient({baseUrl:'https://api.example',getToken:async()=> 'token',fetcher:async function(this:unknown){receiver=this;return Response.json({revision:0,document:null,media:{}})}});
 expect((await client.get()).revision).toBe(0);expect(receiver).toBeUndefined();
});


test('Firestore map key ordering does not turn unchanged snapshots into writes',async()=>{
 const {cloudDocumentSignature}=await import('../src/lib/wardrobe-cloud');
 const left={garments:[{id:'a',name:'Shirt',color:'Blue'}],looks:[]};
 const right={looks:[],garments:[{color:'Blue',name:'Shirt',id:'a'}]};
 expect(cloudDocumentSignature(left)).toBe(cloudDocumentSignature(right));
 expect(cloudDocumentSignature(left)).not.toBe(cloudDocumentSignature({...left,garments:[{...left.garments[0],color:'Red'}]}));
});

test('private fit profile merges independent body and piece edits without copying notes into outfits', () => {
 const piece = { id:'khaki', name:'Khaki trousers', category:'Bottoms' as const, subtype:'Trousers', color:'Khaki', material:'Cotton', source:'photo' as const, image:`asset:${'a'.repeat(64)}` };
 const empty = { garments: [piece], looks: [] };
 const profile = { bodyMeasurements: { inseam: 80.5 }, allowAgentSizing: false };
 const khaki = { score: 5, fitsWell: 'Inseam and seat' };
 const merged = mergeCloudDocuments(empty, { ...empty, fitData: { profile, pieces: {} } }, {
  ...empty, fitData: { pieces: { khaki } },
 });
 expect(merged.fitData).toEqual({ profile, pieces: { khaki } });
 expect(merged.garments).toEqual([piece]);
 expect(mergeCloudDocuments(merged, merged, { ...merged, garments: [] }).fitData).toEqual({ profile, pieces: {} });
});
