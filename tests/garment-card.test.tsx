import {expect,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {GarmentCard} from '../src/prototypes/shared';
import type {DemoController,Garment} from '../src/lib/demo-types';
const piece:Garment={id:'shirt',name:'White shirt',category:'Tops',subtype:'Shirt',color:'White',material:'Cotton',source:'photo',image:'/shirt.png',backImage:'/shirt-back.png'};
const others=[{...piece,id:'pants',name:'Black trousers',category:'Bottoms' as const,image:'/pants.png'},{...piece,id:'jacket',category:'Layers' as const,image:'/jacket.png'},{...piece,id:'shoes',category:'Shoes' as const,image:'/shoes.png'}];
function render(ids:string[]){const demo={allGarments:[piece,...others],selectedIds:ids,toggleGarment:()=>{}} as unknown as DemoController;return renderToStaticMarkup(<GarmentCard garment={piece} demo={demo} inspect={()=>{}}/>)}
test('fit peek reflects selected order, limits previews to two, excludes this card and keeps count',()=>{
 const html=render(['shirt','jacket','pants','shoes']);
 expect(html.match(/class="garment-fit-mini"/g)?.length).toBe(2);
 expect(html).toContain('/jacket.png');expect(html).toContain('/pants.png');expect(html).not.toContain('/shoes.png');
 expect(html).toContain('Your fit · 3 pieces');expect(html).toContain('Remove White shirt from outfit');expect(html).toContain('aria-pressed="true"');
 expect(html).toContain('class="garment-fit-peek" aria-hidden="true"');
});
test('empty fit has no peek and card starts with original photo and unchanged inspect/add controls',()=>{
 const html=render([]);expect(html).not.toContain('garment-fit-peek');expect(html).toContain('src="/shirt.png"');expect(html).not.toContain('/shirt-back.png');expect(html).toContain('View White shirt');expect(html).toContain('Add White shirt to outfit');
});
