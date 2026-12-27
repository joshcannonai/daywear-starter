import { useState } from 'react';
import type { DemoLook, Garment } from '../lib/demo-types';
import { Button, Modal } from '../prototypes/shared';
import './wardrobe-tools.css';
async function imageElement(url:string){const image=new Image();image.crossOrigin='anonymous';image.src=url;await image.decode();return image;}
async function thumbnail(url:string,size:number){const image=await imageElement(url);const scale=Math.min(1,size/Math.max(image.naturalWidth,image.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale);const ctx=canvas.getContext('2d')!;ctx.fillStyle='#f5f3ee';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/jpeg',.78);}
export async function prepareSharedLook(look:DemoLook,garments:Garment[]){
 const pieces=look.pieces||garments.filter(g=>look.itemIds.includes(g.id));
 const frames=await Promise.all((look.frames||[]).slice().sort((a,b)=>a.angle-b.angle).map(async f=>({angle:f.angle,image:await thumbnail(f.url,900)})));
 const smallPieces=await Promise.all(pieces.map(async p=>({name:p.name,image:await thumbnail(p.image,320),status:p.wardrobeStatus||'owned',url:p.sourceUrl})));
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=630;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#f3f1eb';ctx.fillRect(0,0,1200,630);ctx.fillStyle='#2d3e34';ctx.font='36px Georgia';ctx.fillText('daywear.',46,60);ctx.font='42px Georgia';ctx.fillText(look.name.slice(0,35),46,122,1100);
 const images=frames.length?[frames[0].image,...smallPieces.map(p=>p.image).slice(0,4)]:smallPieces.map(p=>p.image);
 for(let i=0;i<images.length;i++){const image=await imageElement(images[i]);const width=1100/images.length;const scale=Math.min((width-20)/image.naturalWidth,430/image.naturalHeight);const w=image.naturalWidth*scale,h=image.naturalHeight*scale;ctx.drawImage(image,50+i*width+(width-w)/2,165+(430-h)/2,w,h);}
 return {name:look.name,frames,pieces:smallPieces,preview:canvas.toDataURL('image/jpeg',.85)};
}
export function ShareLook({look,garments,onClose}:{look:DemoLook;garments:Garment[];onClose:()=>void}){
 const [busy,setBusy]=useState(false),[url,setUrl]=useState(''),[error,setError]=useState(''),[copied,setCopied]=useState(false);
 const share=async()=>{setBusy(true);setError('');try{const data=await prepareSharedLook(look,garments);const response=await fetch('/api/look-share',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not share this look.');setUrl(result.url);}catch(e){setError(e instanceof Error?e.message:'Could not share this look.');}finally{setBusy(false);}};
 const download=async()=>{setBusy(true);try{const data=await prepareSharedLook(look,garments);const a=document.createElement('a');a.href=data.preview;a.download=`daywear-${look.id}.jpg`;a.click();}catch{setError('Could not create the look image.');}finally{setBusy(false);}};
 return <Modal title="Share your look" onClose={onClose}><div className="share-look"><h3>{look.name}</h3><p>Create a page with the pieces and available angles, or send the look board as an image.</p><p className="fine-print">Local preview links work on this computer. Public friend links need cloud storage and deployment; they are not live yet.</p><div className="share-actions"><Button primary disabled={busy} onClick={()=>void share()}>{busy?'Preparing…':'Create preview link'}</Button><Button disabled={busy} onClick={()=>void download()}>Download look image</Button></div>{url&&<><a href={url} target="_blank" rel="noreferrer">Open shared look ↗</a><Button onClick={()=>{void navigator.clipboard.writeText(url).then(()=>setCopied(true)).catch(()=>setError('Copy the link from the opened page.'));}}>{copied?'Copied':'Copy preview link'}</Button></>}{error&&<p role="alert">{error}</p>}</div></Modal>;
}
