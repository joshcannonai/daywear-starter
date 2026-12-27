import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Outfits } from '../src/components/Outfits';
import type { DemoLook, Garment } from '../src/lib/demo-types';

const shirt: Garment = { id:'shirt',name:'White shirt',category:'Tops',subtype:'Shirt',color:'White',material:'Cotton',image:'/synthetic-shirt.png',source:'photo' };
const trousers: Garment = { ...shirt,id:'trousers',name:'Black trousers',category:'Bottoms',color:'Black',image:'/synthetic-trousers.png' };
const first: DemoLook = { id:'first',name:'First saved combination',source:'saved',itemIds:[shirt.id],pieces:[shirt],angle:0,createdAt:'2026-11-02T00:00:00Z' };
const second: DemoLook = { ...first,id:'second',name:'Long saved outfit name with readable words',itemIds:[shirt.id,trousers.id],pieces:[shirt,trousers],favorite:true };
const callbacks = {onLoad:()=>{},onUpdate:()=>{},onShare:()=>{},onRemove:()=>{},onInspect:()=>{}};

test('multiple saved fits expose labeled thumbnail choices and retain real outfit actions',()=>{
  const html=renderToStaticMarkup(<Outfits looks={[first,second]} garments={[shirt,trousers]} {...callbacks}/>);
  expect(html).toContain('aria-label="Choose a saved fit"');
  expect(html).toContain('aria-label="Open saved fit First saved combination"');
  expect(html).toContain('aria-label="Open saved fit Long saved outfit name with readable words"');
  expect(html).toContain('aria-pressed="true"');
  for(const action of ['Search saved fits','Favorites','Previous outfit','Next outfit','Edit name &amp; notes','Use these pieces','Share fit','Delete saved fit'])expect(html).toContain(action);
  expect(html).toContain('/synthetic-trousers.png');
});

test('saved generated views retain angle and download actions while inspiration cannot load pieces',()=>{
  const look: DemoLook={...second,inspirationImage:'/synthetic-inspiration.png',frames:[{angle:0,url:'/synthetic-front.webp',mimeType:'image/webp'},{angle:4,url:'/synthetic-back.webp',mimeType:'image/webp'}]};
  const html=renderToStaticMarkup(<Outfits looks={[look]} garments={[shirt,trousers]} {...callbacks}/>);
  for(const action of ['Saved angles','Previous angle','Next angle','Download view','Share fit'])expect(html).toContain(action);
  expect(html).not.toContain('Use these pieces');
  expect(html).not.toContain('Choose a saved fit');
});
