import { expect,test } from 'bun:test';
import { isPublicAddress,parseProduct } from '../server/product-import';
import { validateSharedLook,renderSharedLook,createLookShareHandler } from '../server/look-share';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const image='data:image/jpeg;base64,AAAA';
const look={name:'My <look>',preview:image,frames:[{angle:0,image},{angle:4,image}],pieces:[{name:'Tee',image,status:'owned' as const,url:'https://shop.example/product'}]};
test('retailer extraction prefers structured product images and attributes',()=>{
 const product=parseProduct('<meta property="og:title" content="Shop"><script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'Product',name:'Cotton tee',image:['/front.jpg','/back.jpg'],brand:{name:'Brand'},color:'White',offers:{price:29,priceCurrency:'USD'}}]})+'</script>','https://shop.example/product');
 expect(product.name).toBe('Cotton tee');expect(product.imageUrls).toEqual(['https://shop.example/front.jpg','https://shop.example/back.jpg']);expect(product.brand).toBe('Brand');
});
test('retailer extraction decodes metadata and handles relative photos',()=>{expect(parseProduct('<meta content="A &amp; B" property="og:title"><meta property="og:image" content="/shirt.png">','https://shop.example/item').name).toBe('A & B');});
test('retailer network rejects private, loopback, metadata and mapped addresses',()=>{for(const host of ['127.0.0.1','10.1.2.3','192.168.1.2','172.16.1.3','169.254.169.254','100.64.0.1','::1','::ffff:127.0.0.1','fd00::1'])expect(isPublicAddress(host)).toBe(false);expect(isPublicAddress('8.8.8.8')).toBe(true);});
test('shared look validation rejects executable links and duplicate views',()=>{expect(validateSharedLook(look)).toBe(true);expect(validateSharedLook({...look,pieces:[{...look.pieces[0],url:'javascript:alert(1)'}]})).toBe(false);expect(validateSharedLook({...look,frames:[look.frames[0],look.frames[0]]})).toBe(false);});
test('shared page has escaped title, open graph image and only available angles',()=>{const html=renderSharedLook(look,'https://daywear.example/api/look-share?id=abc');expect(html).toContain('My &lt;look&gt;');expect(html).toContain('og:image');expect(html).toContain('data-index="1"');expect(html).not.toContain('data-index="2"');});
test('share saves a retrievable look and social preview without provider calls',async()=>{const dir=await mkdtemp(join(tmpdir(),'daywear-share-'));try{const handler=createLookShareHandler(dir,false);const response=await handler(new Request('http://localhost/api/look-share',{method:'POST',body:JSON.stringify(look)}));const {url}=await response.json();expect(response.status).toBe(200);const page=await handler(new Request(url));expect(await page.text()).toContain('The pieces');const preview=await handler(new Request(url+'&image=1'));expect(preview.headers.get('content-type')).toBe('image/jpeg');expect((await handler(new Request('http://localhost/api/look-share?id=../../secrets'))).status).toBe(404);}finally{await rm(dir,{recursive:true,force:true});}});
test('serverless sharing reports missing durable hosting instead of volatile URLs',async()=>{const response=await createLookShareHandler('/tmp/unused',true)(new Request('https://daywear.example/api/look-share',{method:'POST',body:JSON.stringify(look)}));expect(response.status).toBe(503);});

test('retailer HTTP image metadata upgrades to HTTPS without changing the product source',()=>{
 const product=parseProduct('<meta property="og:image" content="http://images.example.com/shirt.jpg">','https://shop.example.com/shirt');
 expect(product.imageUrls).toEqual(['https://images.example.com/shirt.jpg']);
 expect(product.sourceUrl).toBe('https://shop.example.com/shirt');
});
