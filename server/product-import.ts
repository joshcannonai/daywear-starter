import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a===0 || a===10 || a===127 || a>=224 || (a===169&&b===254) || (a===172&&b>=16&&b<=31) || (a===192&&b===168) || (a===100&&b>=64&&b<=127) || (a===198&&(b===18||b===19)));
  }
  if (isIP(address) === 6) return /^(2|3)[0-9a-f]{3}:/i.test(address) && !/^2001:(db8|0):/i.test(address);
  return false;
}
export async function fetchPublic(urlValue: string, maximum=2_000_000, redirects=0): Promise<{body:Buffer;type:string;url:string}> {
  const url = new URL(urlValue);
  if(url.protocol!=='https:' || url.username || url.password || (url.port && url.port!=='443')) throw new Error('Use a public HTTPS product link.');
  const hostname=url.hostname.replace(/^\[|\]$/g,'');
  const addresses=await lookup(hostname,{all:true});
  if(!addresses.length || addresses.some(a=>!isPublicAddress(a.address))) throw new Error('This address is not a public retailer.');
  const pinned=addresses[0];
  return new Promise((resolve,reject)=>{
    const req=httpsRequest(url,{headers:{'User-Agent':'DayWear/0.1 (product preview)','Accept':'text/html,image/*;q=0.9'},lookup:((_host:unknown,options:any,callback:any)=>options?.all?callback(null,[pinned]):callback(null,pinned.address,pinned.family)) as any},res=>{
      if(res.statusCode && res.statusCode>=300 && res.statusCode<400 && res.headers.location){res.resume();if(redirects>=3){reject(new Error('Too many retailer redirects.'));return;}fetchPublic(new URL(res.headers.location,url).href,maximum,redirects+1).then(resolve,reject);return;}
      if(res.statusCode!==200){res.resume();reject(new Error('This retailer could not be read. Add clothing photos instead.'));return;}
      const chunks:Buffer[]=[];let size=0;
      res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>maximum){req.destroy(new Error('The retailer response is too large.'));return;}chunks.push(chunk);});
      res.on('end',()=>resolve({body:Buffer.concat(chunks),type:String(res.headers['content-type']||''),url:url.href}));
      res.on('error',reject);
    });
    req.setTimeout(12_000,()=>req.destroy(new Error('The retailer took too long to respond.')));req.on('error',reject);req.end();
  });
}
const decode=(text:string)=>text.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
export function parseProduct(html:string, pageUrl:string) {
  const meta:Record<string,string>={};
  for(const tag of html.matchAll(/<meta\b[^>]*>/gi)){
    const attrs:Record<string,string>={};for(const attr of tag[0].matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs))attrs[attr[1].toLowerCase()]=decode(attr[3]);
    if(attrs.property||attrs.name)meta[attrs.property||attrs.name]=attrs.content;
  }
  const products:any[]=[];
  function walk(value:any){if(!value||typeof value!=='object')return;if(Array.isArray(value)){value.forEach(walk);return;}if(value['@type']==='Product'||Array.isArray(value['@type'])&&value['@type'].includes('Product'))products.push(value);if(value['@graph'])walk(value['@graph']);}
  for(const script of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{walk(JSON.parse(script[1]));}catch{}}
  const product=products[0];let images=product?.image??meta['og:image']??meta['twitter:image'];if(!Array.isArray(images))images=images?[images]:[];
  const imageUrls=images.map((v:any)=>typeof v==='string'?v:v?.url).filter((v:any)=>typeof v==='string').map((v:string)=>{try{const image=new URL(v,pageUrl);if(image.protocol==='http:')image.protocol='https:';return image.href;}catch{return '';}}).filter(Boolean).slice(0,5);
  const offer=Array.isArray(product?.offers)?product.offers[0]:product?.offers;
  return {name:String(product?.name||meta['og:title']||html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1]||'New piece').slice(0,120),brand:typeof product?.brand==='string'?product.brand:product?.brand?.name,color:String(product?.color||''),material:String(product?.material||''),sourceUrl:pageUrl,imageUrls,price:offer?.price?String(offer.price):undefined,currency:offer?.priceCurrency};
}
export async function handleProductImport(request:Request):Promise<Response>{
  const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  try{
    const text=await request.text();if(text.length>4096)return json({error:'Link request is too large.'},413);
    const {url}=JSON.parse(text);if(typeof url!=='string'||url.length>2048)return json({error:'Enter a product link.'},400);
    const page=await fetchPublic(url);if(!page.type.includes('text/html'))throw new Error('Use a product page, or upload the clothing image.');
    const html=page.body.toString('utf8');
    let product=parseProduct(html,page.url);
    if (/Shopify/i.test(html) && /\/products\/[^/]+/.test(new URL(page.url).pathname)) {
      try {
        const structuredUrl=new URL(page.url);structuredUrl.search='';structuredUrl.pathname=structuredUrl.pathname.replace(/\/$/,'')+'.js';
        const structured=await fetchPublic(structuredUrl.href);
        const data=JSON.parse(structured.body.toString('utf8'));
        if(Array.isArray(data.images)&&data.images.length) product={...product,name:String(data.title||product.name).slice(0,120),brand:data.vendor||product.brand,imageUrls:data.images.filter((image:unknown)=>typeof image==='string').slice(0,5).map((image:string)=>new URL(image,page.url).href.replace(/^http:/,'https:'))};
      } catch { /* Retailer metadata remains usable when structured data is unavailable. */ }
    }
    const images: {url:string;data:string}[]=[];
    let totalImageBytes=0;
    for(const imageUrl of product.imageUrls.slice(0,3)){try{const image=await fetchPublic(imageUrl,2_000_000);const mime=image.type.split(';')[0];if(!['image/jpeg','image/png','image/webp','image/avif'].includes(mime))continue;if(totalImageBytes+image.body.length>2_500_000)continue;totalImageBytes+=image.body.length;images.push({url:image.url,data:`data:${mime};base64,${image.body.toString('base64')}`});}catch{}}
    if(!images.length)throw new Error('No usable product photo was found. Add the retailer’s clothing photos instead.');
    return json({...product,images});
  }catch(error){return json({error:error instanceof Error?error.message:'Could not read this product link.'},400);}
}
