import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { type CloudDocument, type CloudMedia, type CloudStore, createCloudHandler, MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES, type Snapshot } from '../cloud/handler';

const origin='https://daywear.example';
const image=new TextEncoder().encode('synthetic clothing bytes');
const hash=createHash('sha256').update(image).digest('hex');
const otherHash=createHash('sha256').update('other').digest('hex');
const document=():CloudDocument=>({garments:[{id:'shirt',name:'Shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'photo',sourceUrl:'https://retailer.example/shirt',image:`asset:${hash}`,estimatedAngles:true,angleImages:{1:`asset:${hash}`}}],looks:[{id:'fit',name:'Daily',itemIds:['shirt'],angle:0,createdAt:'2026-10-30T00:00:00Z',source:'saved',pieces:[{id:'shirt',name:'Shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'photo',image:`asset:${hash}`}]}]});
function fixture(publicOrigin?:string,checkDelay=0){
 const snapshots=new Map<string,Snapshot>();const objects=new Set<string>();const writes:string[]=[];let activeChecks=0,maxChecks=0,totalChecks=0;let time=Date.parse('2026-10-30T00:00:00Z');
 const store:CloudStore={async entitled(principal){return principal.uid!=='denied'},async read(uid){return snapshots.get(uid)??{revision:0,document:null}},async write(uid,expectedRevision,value){const previous=snapshots.get(uid)??{revision:0,document:null};if(previous.revision!==expectedRevision)return null;const saved={revision:previous.revision+1,document:value};snapshots.set(uid,saved);writes.push(uid);return saved}};
 const media:CloudMedia={async exists(uid,value){activeChecks++;totalChecks++;maxChecks=Math.max(maxChecks,activeChecks);if(checkDelay)await new Promise(resolve=>setTimeout(resolve,checkDelay));activeChecks--;return objects.has(`${uid}/${value}`)},async put(uid,value){objects.add(`${uid}/${value}`)},async get(uid,value,variant){return objects.has(`${uid}/${value}`)?{body:variant==='full'?image:new TextEncoder().encode('thumbnail'),type:'image/webp'}:null}};
 const handler=createCloudHandler({store,media,origins:[origin],signingSecret:'a'.repeat(32),publicOrigin,now:()=>time,async verifyToken(token){if(['expired','wrong-audience','revoked','malformed'].includes(token))throw new Error('sensitive provider detail');return {uid:token,email:`${token}@example.com`,emailVerified:true}}});
 const request=(path:string,token:string|undefined='alice',method='GET',body?:unknown,headers:Record<string,string>={})=>handler(new Request(`${origin}${path}`,{method,headers:{origin,...(token?{Authorization:`Bearer ${token}`}:{}) ,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 return{handler,request,snapshots,objects,writes,checks:()=>({max:maxChecks,total:totalChecks,active:activeChecks}),advance:(milliseconds:number)=>{time+=milliseconds}};
}

test('private snapshot access requires verified identity and product permission',async()=>{
 const f=fixture();
 expect((await f.request('/v1/wardrobe','')).status).toBe(401);
 for(const token of ['expired','wrong-audience','revoked','malformed']){const response=await f.request('/v1/wardrobe',token);expect(response.status).toBe(401);expect(await response.text()).not.toContain('sensitive');}
 expect((await f.request('/v1/wardrobe','denied')).status).toBe(403);
 expect(await (await f.request('/v1/wardrobe')).json()).toEqual({revision:0,document:null,media:{}});
});

test('account-scoped assets and snapshots prevent guessed cross-account access',async()=>{
 const f=fixture();f.objects.add(`alice/${hash}`);
 const saved=await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()});expect(saved.status).toBe(200);
 expect((await f.request('/v1/wardrobe','bob','PUT',{expectedRevision:0,document:document()})).status).toBe(400);
 expect(await (await f.request('/v1/wardrobe','bob')).json()).toEqual({revision:0,document:null,media:{}});
 const result=await saved.json();const full=result.media[hash].full;
 expect((await f.handler(new Request(full))).status).toBe(200);
 expect((await f.handler(new Request(full.replace('/alice/','/bob/')))).status).toBe(403);
 expect(f.writes).toEqual(['alice']);
});

test('stale revisions never overwrite current wardrobe and missing assets never commit',async()=>{
 const f=fixture();
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).status).toBe(400);expect(f.writes).toHaveLength(0);
 f.objects.add(`alice/${hash}`);
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).status).toBe(200);
 const changed=document();changed.garments[0].name='Changed on device two';
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:changed})).status).toBe(409);
 expect(f.snapshots.get('alice')?.document?.garments[0].name).toBe('Shirt');
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:1,document:changed})).status).toBe(200);
 expect(f.snapshots.get('alice')?.revision).toBe(2);
});

test('binary uploads validate hash, MIME and size and repeating an upload is idempotent',async()=>{
 const f=fixture();const upload=(value:Uint8Array,pathHash=hash,type='image/png',extra:Record<string,string>={})=>f.handler(new Request(`${origin}/v1/assets/${pathHash}`,{method:'PUT',headers:{Origin:origin,Authorization:'Bearer alice','Content-Type':type,...extra},body:value}));
 expect((await upload(image,otherHash)).status).toBe(400);
 expect((await upload(image,hash,'text/html')).status).toBe(415);
 expect((await upload(image,hash,'image/png',{'Content-Length':String(MAX_IMAGE_BYTES+1)})).status).toBe(413);
 expect(await (await upload(image)).json()).toEqual({asset:`asset:${hash}`});
 expect((await upload(image)).status).toBe(200);expect(f.objects.size).toBe(1);
 const hugeStream=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(MAX_IMAGE_BYTES));controller.enqueue(new Uint8Array(1));controller.close()}});
 const streamed=new Request(`${origin}/v1/assets/${hash}`,{method:'PUT',headers:{Authorization:'Bearer alice','Content-Type':'image/png'},body:hugeStream,duplex:'half'} as RequestInit);
 expect((await f.handler(streamed)).status).toBe(413);
});

test('media links expire, bind the image variant and never expose provider details',async()=>{
 const f=fixture();f.objects.add(`alice/${hash}`);
 await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()});
 const result=await(await f.request('/v1/wardrobe')).json();const {full,thumbnail}=result.media[hash];
 expect((await f.handler(new Request(thumbnail))).status).toBe(200);
 expect((await f.handler(new Request(full.replace('/full?','/thumbnail?')))).status).toBe(403);
 const tampered=new URL(full);tampered.searchParams.set('expires',String(Number(tampered.searchParams.get('expires'))+86400));expect((await f.handler(new Request(tampered))).status).toBe(403);
 f.advance(900001);expect((await f.handler(new Request(full))).status).toBe(403);
 expect((await f.handler(new Request(`${origin}/v1/media/alice/${hash}/full`))).status).toBe(403);
});

test('documents reject source frames, nonprivate image references and malformed records',async()=>{
 const f=fixture();f.objects.add(`alice/${hash}`);
 const invalid:CloudDocument[]=[];
 for(const image of ['blob:local','/api/my-closet/front','https://public.example/image.png','data:image/png;base64,YQ==']){const next=document();next.garments[0].image=image;invalid.push(next)}
 const source=document();source.garments[0].videoEvidence={originalImages:{front:`asset:${hash}`}};invalid.push(source);
 const duplicate=document();duplicate.garments.push({...duplicate.garments[0]});invalid.push(duplicate);
 const badCategory=document();badCategory.garments[0].category='Unknown';invalid.push(badCategory);
 const badLook=document();badLook.looks[0].frames=[{angle:9,url:`asset:${hash}`,mimeType:'image/png'}];invalid.push(badLook);
 for(const value of invalid)expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:value})).status).toBe(400);
 const huge=document();huge.garments[0].extra='x'.repeat(MAX_DOCUMENT_BYTES);expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:huge})).status).toBe(413);
 expect(f.writes).toHaveLength(0);
});

test('CORS permits only exact selected origins, including preflights',async()=>{
 const f=fixture();
 expect((await f.request('/v1/wardrobe','alice','GET',undefined,{origin:'https://daywear.example.attacker.test'})).status).toBe(403);
 const options=await f.handler(new Request(`${origin}/v1/wardrobe`,{method:'OPTIONS',headers:{origin}}));expect(options.status).toBe(204);expect(options.headers.get('Access-Control-Allow-Origin')).toBe(origin);expect(options.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
 expect(()=>createCloudHandler({store:{} as CloudStore,media:{} as CloudMedia,verifyToken:async()=>({uid:'a'}),origins:['*'],signingSecret:'a'.repeat(32)})).toThrow();
 expect(()=>createCloudHandler({store:{} as CloudStore,media:{} as CloudMedia,verifyToken:async()=>({uid:'a'}),origins:[origin],signingSecret:'short'})).toThrow();
});

test('real image adapter validates actual format and generates bounded nonpersonal thumbnails',async()=>{
 const {prepareThumbnail}=await import('../cloud/google');
 const sharp=(await import('../cloud/node_modules/sharp')).default;
 const source=await sharp({create:{width:900,height:700,channels:4,background:{r:10,g:20,b:30,alpha:1}}}).png().toBuffer();
 const thumbnail=await prepareThumbnail(source,'image/png');const meta=await sharp(thumbnail).metadata();
 expect(meta.format).toBe('webp');expect(meta.width).toBe(512);expect(meta.height).toBeLessThanOrEqual(512);
 await expect(prepareThumbnail(source,'image/jpeg')).rejects.toThrow('unsupported');
 await expect(prepareThumbnail(new TextEncoder().encode('not an image'),'image/png')).rejects.toThrow('unsupported');
}, 15000);


test('production public origin keeps signed media HTTPS behind a TLS-terminating proxy',async()=>{
 const f=fixture('https://api.daywear.example');f.objects.add(`alice/${hash}`);
 const saved=await (await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).json();
 expect(saved.media[hash].full).toStartWith('https://api.daywear.example/v1/media/alice/');
 expect((await f.handler(new Request(saved.media[hash].full))).status).toBe(200);
});


test('snapshot polling keeps media URLs stable within a ten-minute interval',async()=>{
 const f=fixture();f.objects.add(`alice/${hash}`);
 const first=await(await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).json();
 f.advance(30000);
 const polled=await(await f.request('/v1/wardrobe')).json();expect(polled.media).toEqual(first.media);
 f.advance(570000);
 const refreshed=await(await f.request('/v1/wardrobe')).json();expect(refreshed.media[hash].full).not.toBe(first.media[hash].full);
 expect((await f.handler(new Request(first.media[hash].full))).status).toBe(200);
 expect((await f.handler(new Request(refreshed.media[hash].full))).status).toBe(200);
});

test('large snapshot verification uses at most eight concurrent asset checks',async()=>{
 const f=fixture(undefined,2);const pieces=Array.from({length:50},(_,index)=>{const value=createHash('sha256').update(String(index)).digest('hex');f.objects.add(`alice/${value}`);return {...document().garments[0],id:`piece-${index}`,image:`asset:${value}`,angleImages:{}}});
 const result=await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:{garments:pieces,looks:[]}});
 expect(result.status).toBe(200);expect(f.checks().total).toBe(50);expect(f.checks().max).toBe(8);expect(f.checks().active).toBe(0);
});

test('metadata edits to a full wardrobe reuse committed assets without storage checks',async()=>{
 const f=fixture();const pieces=Array.from({length:1059},(_,index)=>{const value=createHash('sha256').update(`full-${index}`).digest('hex');f.objects.add(`alice/${value}`);return {...document().garments[0],id:`piece-${index}`,image:`asset:${value}`,angleImages:{}}});
 const wardrobe={garments:pieces,looks:[]};
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:wardrobe})).status).toBe(200);
 expect(f.checks().total).toBe(1059);
 const changed=structuredClone(wardrobe);changed.garments[0].name='Updated shirt';
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:1,document:changed})).status).toBe(200);
 expect(f.checks().total).toBe(1059);
 expect(f.snapshots.get('alice')?.revision).toBe(2);
 expect(f.snapshots.get('alice')?.document?.garments[0].name).toBe('Updated shirt');
});

test('only newly referenced assets are checked and another account cannot lend one',async()=>{
 const f=fixture();f.objects.add(`alice/${hash}`);
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).status).toBe(200);
 const changed=document();changed.garments[0].backImage=`asset:${otherHash}`;
 f.objects.add(`bob/${otherHash}`);
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:1,document:changed})).status).toBe(400);
 expect(f.checks().total).toBe(2);expect(f.writes).toHaveLength(1);
 f.objects.add(`alice/${otherHash}`);
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:1,document:changed})).status).toBe(200);
 expect(f.checks().total).toBe(3);expect(f.snapshots.get('alice')?.revision).toBe(2);
});

test('stale updates reject before new asset checks and CAS still rejects a concurrent commit',async()=>{
 const f=fixture(undefined,10);f.objects.add(`alice/${hash}`);f.objects.add(`alice/${otherHash}`);
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:document()})).status).toBe(200);
 const changed=document();changed.garments[0].backImage=`asset:${otherHash}`;
 expect((await f.request('/v1/wardrobe','alice','PUT',{expectedRevision:0,document:changed})).status).toBe(409);
 expect(f.checks().total).toBe(1);
 const pending=f.request('/v1/wardrobe','alice','PUT',{expectedRevision:1,document:changed});
 while(f.checks().active===0)await new Promise(resolve=>setTimeout(resolve,1));
 const concurrent=document();concurrent.garments[0].name='Concurrent edit';
 f.snapshots.set('alice',{revision:2,document:concurrent});
 expect((await pending).status).toBe(409);
 expect(f.snapshots.get('alice')?.document?.garments[0].name).toBe('Concurrent edit');
 expect(f.writes).toHaveLength(1);
});

test('private fit data survives legacy clients and can be explicitly cleared', async () => {
 const f = fixture();
 f.objects.add(`alice/${hash}`);
 const fitData = {
  profile: { bodyMeasurements: { chestCircumference: 102.5 }, allowAgentSizing: false },
  pieces: { shirt: { score: 5, fitsWell: 'Shoulders', garmentMeasurements: { chestCircumference: 112 }, measurementSource: { kind: 'measured' as const } } },
 };
 const save = (value: unknown, expectedRevision: number) => f.request('/v1/wardrobe', 'alice', 'PUT', { expectedRevision, document: value });
 expect((await save({ ...document(), fitData: { ...fitData, pieces: { missing: fitData.pieces.shirt } } }, 0)).status).toBe(400);
 expect((await save({ ...document(), fitData }, 0)).status).toBe(200);
 expect((await save(document(), 1)).status).toBe(200);
 expect(f.snapshots.get('alice')?.revision).toBe(1);
 const renamed = document();
 renamed.garments[0].name = 'Changed by older client';
 expect((await save(renamed, 1)).status).toBe(200);
 expect(f.snapshots.get('alice')?.document?.fitData).toEqual(fitData);
 expect((await (await f.request('/v1/wardrobe','bob')).json()).document).toBeNull();
 expect((await save({ ...renamed, fitData: null }, 2)).status).toBe(200);
 expect(f.snapshots.get('alice')?.document?.fitData).toBeNull();
});
