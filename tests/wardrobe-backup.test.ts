import { expect, test } from 'bun:test';
import { packLocalValue, unpackLocalValue } from '../src/lib/local-persistence';
import { createDemoStore } from '../src/lib/useDemo';
import { createWardrobeArchive, decodeWardrobeBackup, encodeWardrobeBackup, MAX_ARCHIVE_BYTES, MAX_BACKUP_BYTES, MAX_BACKUP_MB, readWardrobeBackup } from '../src/lib/wardrobe-backup';

test('prepared garment backup keeps both clean images and original recording evidence',async()=>{
 const store=createDemoStore();
 store.mergeLocalGarments([{id:'prepared',name:'Prepared shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'video',image:'/api/my-closet/image/prepared/prepared-front',videoEvidence:{recording:'Recording 1',frontSeconds:30,preparedViews:['front'],originalImages:{front:'/api/my-closet/image/prepared/front'}}}]);
 const backup=await encodeWardrobeBackup(store.getSnapshot(),async url=>new Blob([url],{type:'image/png'}));
 let n=0;const restored=decodeWardrobeBackup(backup,()=>`blob:restored-${++n}`);
 expect(restored.value.garments[0].image).toBe('blob:restored-1');
 expect(restored.value.garments[0].videoEvidence?.originalImages?.front).toBe('blob:restored-2');
 expect(restored.value.garments[0].videoEvidence?.preparedViews).toEqual(['front']);
});

test('backup round trip preserves shared clothing and saved-fit image bytes, without reference library', async () => {
 const store=createDemoStore(undefined,{createID:()=> 'shirt'});
 store.actions.addPhotoGarment({name:'Blue tee',category:'Tops',subtype:'Short sleeve',color:'Blue',material:'Cotton',image:'blob:shirt'});
 store.actions.selectPieces(['shirt']);store.actions.saveLook('Daily');
 const text=await encodeWardrobeBackup(store.getSnapshot(),async()=>new Blob(['image bytes'],{type:'image/png'}));
 const decoded:Blob[]=[];
 const backup=decodeWardrobeBackup(text,blob=>{decoded.push(blob);return 'blob:restored'});
 expect(backup.value.garments[0].image).toBe('blob:restored');
 expect(backup.value.looks[0].pieces?.[0].image).toBe('blob:restored');
 expect(backup.value.selectedIds).toEqual(['shirt']);
 expect(decoded).toHaveLength(1);expect(await decoded[0].text()).toBe('image bytes');
 expect(backup.value.stage).toBe('closet');expect(backup.value.job).toBeNull();
 expect(JSON.parse(text)).not.toHaveProperty('references');
});
test('backup embeds local endpoint images so they no longer depend on original files', async()=>{
 const store=createDemoStore();store.actions.addImportedGarment({id:'local',name:'Local',category:'Tops',subtype:'Short sleeve',color:'Blue',material:'Cotton',source:'video',image:'/api/local-closet/image/local'});
 const text=await encodeWardrobeBackup(store.getSnapshot(),async()=>new Blob(['local image'],{type:'image/png'}));
 const restored=decodeWardrobeBackup(text,()=> 'blob:restored');expect(restored.value.garments[0].image).toBe('blob:restored');
});
test('invalid version, missing images and invalid wardrobe reject before restore',()=>{
 expect(()=>decodeWardrobeBackup('{}')).toThrow();
 expect(()=>decodeWardrobeBackup(JSON.stringify({format:'daywear-wardrobe',version:2,blobs:{},value:{}}))).toThrow();
 expect(()=>decodeWardrobeBackup(JSON.stringify({format:'daywear-wardrobe',version:1,blobs:{},value:{garments:[{image:{__daywearBlob:'missing'}}],looks:[],selectedIds:[]}}))).toThrow();
});
test('invalid state releases URLs allocated during decoding',()=>{
 const released:string[]=[];
 expect(()=>decodeWardrobeBackup(JSON.stringify({format:'daywear-wardrobe',version:1,blobs:{a:{type:'image/png',data:btoa('bytes')}},value:{garments:[{image:{__daywearBlob:'a'}}],looks:[],selectedIds:[]}}),()=> 'blob:temporary',url=>released.push(url))).toThrow();
 expect(released).toEqual(['blob:temporary']);
});
test('My Closet backup embeds recorded front and back frames and retains evidence',async()=>{
 const store=createDemoStore();store.mergeLocalGarments([{id:'recorded',name:'Recorded shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Not confirmed',source:'video',image:'/api/my-closet/image/recorded/front',backImage:'/api/my-closet/image/recorded/back',videoEvidence:{recording:'Recording 1',frontSeconds:30,backSeconds:35}}]);
 const reads:string[]=[];
 const backup=await encodeWardrobeBackup(store.getSnapshot(),async url=>{reads.push(url);return new Blob([url],{type:'image/jpeg'})});
 let n=0;const restored=decodeWardrobeBackup(backup,()=>`blob:restored-${++n}`);
 expect(reads).toEqual(['/api/my-closet/image/recorded/front','/api/my-closet/image/recorded/back']);
 expect(restored.value.garments[0]).toMatchObject({image:'blob:restored-1',backImage:'blob:restored-2',videoEvidence:{recording:'Recording 1',frontSeconds:30,backSeconds:35}});
});

test('private inferred angles survive backup with their estimate label and original evidence', async () => {
 const store=createDemoStore();
 store.mergeLocalGarments([{id:'angles',name:'Shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'video',image:'/api/my-closet/image/angles/prepared-front',angleImages:{1:'/api/my-closet/image/angles/inferred-1',4:'/api/my-closet/image/angles/inferred-4'},estimatedAngles:true,videoEvidence:{recording:'Recording 1',frontSeconds:12,preparedViews:['front'],originalImages:{front:'/api/my-closet/image/angles/front'}}}]);
 store.actions.selectPieces(['angles']);store.actions.saveLook('Angle fit');
 const reads:string[]=[];
 const encoded=await encodeWardrobeBackup(store.getSnapshot(),async url=>{reads.push(url);return new Blob([url],{type:'image/webp'})});
 expect(new Set(reads).size).toBe(4);
 expect(reads).toHaveLength(4);
 const blobs=new Map<string,Blob>();let count=0;
 const restored=decodeWardrobeBackup(encoded,blob=>{const url=`blob:angle-${++count}`;blobs.set(url,blob);return url});
 const piece=restored.value.garments[0];
 expect(piece.estimatedAngles).toBe(true);
 expect(piece.backImage).toBeUndefined();
 expect(await blobs.get(piece.angleImages![4]!)!.text()).toBe('/api/my-closet/image/angles/inferred-4');
 expect(await blobs.get(piece.videoEvidence!.originalImages!.front)!.text()).toBe('/api/my-closet/image/angles/front');
 expect(restored.value.looks[0].pieces?.[0]).toMatchObject(piece);
});

test('Wishlist backup embeds nested retailer references once across garments and saved fits', async () => {
 const store=createDemoStore();
 store.mergeLocalGarments([{id:'wish',name:'Wishlist shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'link',wardrobeStatus:'wishlist',image:'/dream/front.webp',backImage:'/dream/back.webp',retailerImages:[{view:'back',image:'/dream/back.webp',sourceImageUrl:'https://retailer.example/back.jpg'},{view:'detail',image:'/dream/detail.webp',sha256:'detail-hash'}]}]);
 store.actions.selectPieces(['wish']);store.actions.saveLook('Wishlist fit');
 const reads:string[]=[];
 const text=await encodeWardrobeBackup(store.getSnapshot(),async url=>{reads.push(url);await Promise.resolve();return new Blob([url],{type:'image/webp'})});
 expect(reads.sort()).toEqual(['/dream/back.webp','/dream/detail.webp','/dream/front.webp']);
 expect(Object.keys(JSON.parse(text).blobs)).toHaveLength(3);
 const decoded=new Map<string,Blob>();let count=0;
 const result=decodeWardrobeBackup(text,blob=>{const url=`blob:wishlist-${++count}`;decoded.set(url,blob);return url});
 const piece=result.value.garments[0];
 expect(piece.wardrobeStatus).toBe('wishlist');
 expect(await decoded.get(piece.image)!.text()).toBe('/dream/front.webp');
 expect(await decoded.get(piece.backImage!)!.text()).toBe('/dream/back.webp');
 expect(await decoded.get(piece.retailerImages![1].image)!.text()).toBe('/dream/detail.webp');
 expect(piece.retailerImages![0].image).toBe(piece.backImage!);
 expect(piece.retailerImages![0].sourceImageUrl).toBe('https://retailer.example/back.jpg');
 expect(result.value.looks[0].pieces?.[0]).toMatchObject(piece);
 expect(result.value.looks[0].itemIds).toEqual(['wish']);
 expect(result.urls).toHaveLength(3);
});

test('backup rejects oversized base64 payload before allocating encoded image strings', async () => {
 class OversizedImage extends Blob {
  get size(){return MAX_BACKUP_BYTES;}
  async arrayBuffer():Promise<ArrayBuffer>{throw new Error('Oversized image must not be encoded');}
 }
 const store=createDemoStore();
 store.mergeLocalGarments([{id:'huge',name:'Huge',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'link',image:'/dream/huge.webp'}]);
 expect(MAX_BACKUP_MB).toBe(256);
 expect(MAX_BACKUP_BYTES).toBe(256*1024*1024);
 await expect(encodeWardrobeBackup(store.getSnapshot(),async()=>new OversizedImage([],{type:'image/webp'}))).rejects.toThrow('256 MB backup limit');
});

test('backup rejects invalid nested retailer images in saved fits', async () => {
 const store=createDemoStore();
 store.mergeLocalGarments([{id:'wish',name:'Wishlist shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'link',image:'/dream/front.webp'}]);
 store.actions.selectPieces(['wish']);store.actions.saveLook('Wishlist fit');
 const state=store.getSnapshot();
 state.looks[0].pieces![0].retailerImages=[{view:'detail',image:'javascript:invalid'}];
 await expect(encodeWardrobeBackup(state,async()=>new Blob(['bytes'],{type:'image/webp'}))).rejects.toThrow('not a valid DayWear wardrobe backup');
});

type TestManifest = { images: { id: string; offset: number; size: number; type: string; sha256: string }[]; value: { garments: Record<string,unknown>[] } };

async function editArchive(archive: Blob, edit: (manifest: TestManifest) => void) {
 const size=new DataView(await archive.slice(0,12).arrayBuffer()).getUint32(8,true);
 const manifest=JSON.parse(await archive.slice(12,12+size).text());edit(manifest);
 const json=new TextEncoder().encode(JSON.stringify(manifest));
 const header=new Uint8Array(12);header.set(new TextEncoder().encode('DAYWEAR\n'));new DataView(header.buffer).setUint32(8,json.length,true);
 return new Blob([header,json,archive.slice(12+size)]);
}

test('binary backup preserves all image kinds, saved fits, edits and evidence through device persistence and refresh',async()=>{
 const store=createDemoStore();
 const piece={id:'binary',name:'Edited shirt',category:'Tops' as const,subtype:'Shirt',color:'Blue',material:'Cotton',size:'XL',source:'video' as const,image:'/api/my-closet/image/binary/front',backImage:'/api/my-closet/image/binary/back',angleImages:{1:'/api/my-closet/image/binary/angle-1'},rotation16Images:{1:'/api/my-closet/image/binary/rotation-1'},estimatedAngles:true,estimatedRotation16:true,retailerImages:[{view:'detail',image:'https://retailer.example/image.webp',sourceImageUrl:'https://retailer.example/original.webp'}],videoEvidence:{recording:'Recording 1',frontSeconds:12,originalImages:{front:'/api/my-closet/image/binary/source'}}};
 store.mergeLocalGarments([piece]);store.actions.updateGarment('binary',{size:'XXL',material:'Linen'});store.actions.selectPieces(['binary']);store.actions.saveLook('Daily fit');
 store.actions.updateLook(store.getSnapshot().looks[0].id,{note:'Keep this combination',favorite:true});
 const state=store.getSnapshot();state.looks[0].frames=[{angle:0,url:'blob:preview',mimeType:'image/png'}];state.looks[0].inspirationImage='data:image/png;base64,YQ==';
 const reads:string[]=[];let active=0,maxActive=0;
 const archive=await createWardrobeArchive(state,async url=>{reads.push(url);active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setTimeout(resolve,1));active--;return new Blob([url],{type:'image/png'})});
 expect(maxActive).toBeLessThanOrEqual(4);expect(reads).toHaveLength(8);expect(new Set(reads).size).toBe(8);
 expect(reads).not.toContain('https://retailer.example/original.webp');
 const images=new Map<string,Blob>();let n=0;
 const restored=await readWardrobeBackup(archive,blob=>{const url=`blob:restored-${++n}`;images.set(url,blob);return url});
 expect(restored.value.looks[0]).toMatchObject({name:'Daily fit',note:'Keep this combination',favorite:true,itemIds:['binary']});
 const packed=await packLocalValue(restored.value,async url=>images.get(url)!);
 const persistedImages=new Map<string,Blob>();let count=0;
 const persisted=unpackLocalValue<typeof restored.value>(packed,blob=>{const url=`blob:device-${++count}`;persistedImages.set(url,blob);return url});
 const fresh=createDemoStore();fresh.restore(persisted.value);fresh.mergeLocalGarments([{...piece,size:'L',material:'Not confirmed'}]);
 const result=fresh.getSnapshot();const garment=result.garments[0];
 expect(garment.size).toBe('XXL');expect(garment.material).toBe('Linen');expect(garment.estimatedRotation16).toBe(true);
 expect(await persistedImages.get(garment.rotation16Images![1]!)!.text()).toBe(piece.rotation16Images[1]);
 expect(await persistedImages.get(garment.videoEvidence!.originalImages!.front)!.text()).toBe(piece.videoEvidence.originalImages.front);
 expect(await persistedImages.get(result.looks[0].frames![0].url)!.text()).toBe('blob:preview');
 expect(await persistedImages.get(result.looks[0].inspirationImage!)!.text()).toBe('data:image/png;base64,YQ==');
 expect(result.looks[0].pieces![0].image).toBe(garment.image);
});

test('binary archive over 256 MiB restores using slices without whole-file strings or buffers',async()=>{
 const store=createDemoStore();
 const image=new Blob([new Uint8Array(33*1024*1024)],{type:'image/png'});
 store.mergeLocalGarments(Array.from({length:8},(_,i)=>({id:`large-${i}`,name:`Piece ${i}`,category:'Tops' as const,subtype:'Shirt',color:'Blue',material:'Cotton',source:'photo' as const,image:`/dream/large-${i}.png`})));store.actions.selectPieces(['large-0']);store.actions.saveLook('Large collection');
 const archive=await createWardrobeArchive(store.getSnapshot(),async()=>image);
 expect(archive.size).toBeGreaterThan(MAX_BACKUP_BYTES);
 class SliceOnlyArchive extends Blob {
  async text():Promise<string>{throw new Error('Do not read the whole archive as text');}
  async arrayBuffer():Promise<ArrayBuffer>{throw new Error('Do not read the whole archive into memory');}
 }
 let n=0;const restored=await readWardrobeBackup(new SliceOnlyArchive([archive]),()=>`blob:large-${++n}`);
 expect(restored.value.garments).toHaveLength(8);expect(restored.value.looks[0].name).toBe('Large collection');expect(restored.urls).toHaveLength(8);
});

test('binary restore rejects damaged payloads, invalid ranges and malformed metadata before committing',async()=>{
 const store=createDemoStore();store.mergeLocalGarments([{id:'check',name:'Shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'photo',image:'/dream/check.png'}]);
 const archive=await createWardrobeArchive(store.getSnapshot(),async()=>new Blob(['image bytes'],{type:'image/png'}));
 const createURL=()=>{throw new Error('Should not allocate URLs');};
 await expect(readWardrobeBackup(archive.slice(0,10),createURL)).rejects.toThrow();
 await expect(readWardrobeBackup(archive.slice(0,archive.size-1),createURL)).rejects.toThrow();
 await expect(readWardrobeBackup(new Blob([archive,'extra']),createURL)).rejects.toThrow();
 await expect(readWardrobeBackup(new Blob([archive.slice(0,archive.size-1),'x']),createURL)).rejects.toThrow('damaged');
 for(const edit of [(m:TestManifest)=>{m.images[0].offset=-1},(m:TestManifest)=>{m.images[0].size=0.5},(m:TestManifest)=>{m.images[0].size=Number.MAX_SAFE_INTEGER},(m:TestManifest)=>{m.images[0].type='text/html'},(m:TestManifest)=>{m.images.push({...m.images[0]})},(m:TestManifest)=>{m.images[0].sha256='invalid'}]) {
  await expect(readWardrobeBackup(await editArchive(archive,edit),createURL)).rejects.toThrow();
 }
 const header=new Uint8Array(await archive.slice(0,12).arrayBuffer());new DataView(header.buffer).setUint32(8,17*1024*1024,true);
 await expect(readWardrobeBackup(new Blob([header,archive.slice(12)]),createURL)).rejects.toThrow();
 const released:string[]=[];
 await expect(readWardrobeBackup(await editArchive(archive,m=>{m.value.garments[0].category='Invalid'}),()=> 'blob:temporary',url=>released.push(url))).rejects.toThrow();
 expect(released).toEqual(['blob:temporary']);
 await expect(readWardrobeBackup(await editArchive(archive,m=>{m.value.garments[0].image={__daywearBlob:'missing'}}))).rejects.toThrow('missing');
});

test('file restore accepts legacy JSON, while export failures never create a partial archive',async()=>{
 const store=createDemoStore();store.mergeLocalGarments([{id:'legacy',name:'Shirt',category:'Tops',subtype:'Shirt',color:'Blue',material:'Cotton',source:'photo',image:'/dream/check.png'}]);
 const legacy=await encodeWardrobeBackup(store.getSnapshot(),async()=>new Blob(['legacy'],{type:'image/png'}));
 expect((await readWardrobeBackup(new Blob([legacy]),()=> 'blob:legacy')).value.garments[0].image).toBe('blob:legacy');
 await expect(createWardrobeArchive(store.getSnapshot(),async()=>{throw new Error('Missing image')})).rejects.toThrow('Missing image');
 await expect(createWardrobeArchive(store.getSnapshot(),async()=>new Blob(['bad'],{type:'text/html'}))).rejects.toThrow('unsupported');
 class OversizedImage extends Blob { get size(){return MAX_ARCHIVE_BYTES;} }
 await expect(createWardrobeArchive(store.getSnapshot(),async()=>new OversizedImage(['big'],{type:'image/png'}))).rejects.toThrow('8 GiB');
});

test('fit measurements survive the private wardrobe archive outside the look snapshot', async () => {
 const store = createDemoStore(undefined, { createID: () => 'test-fit-id' });
 const id = store.actions.addImportedGarment({ id: 'khaki', name: 'Khaki trousers', color: 'Khaki', category: 'Bottoms', subtype: 'Trousers', source: 'photo', material: 'Cotton', image: 'data:image/png;base64,YQ==' });
 expect(id).toBe('khaki');
 store.actions.saveBodyMeasurements({ bodyMeasurements: { inseam: 81.28 }, allowAgentSizing: false });
 store.actions.savePieceFit('khaki', { score: 5, garmentMeasurements: { inseam: 82 }, measurementSource: { kind: 'measured' } });
 store.actions.saveLook('Weekend', ['khaki']);
 const state = store.getSnapshot();
 const backup = await createWardrobeArchive(state, async () => new Blob(['a'], { type: 'image/png' }));
 const restored = await readWardrobeBackup(backup);
 expect(restored.value.fitData).toEqual(state.fitData);
 expect(restored.value.looks[0].pieces?.[0]).not.toHaveProperty('pieceFit');
 expect(restored.value.looks[0].pieces?.[0]).not.toHaveProperty('bodyMeasurements');
 restored.urls.forEach(url => URL.revokeObjectURL(url));
 store.dispose();
});
