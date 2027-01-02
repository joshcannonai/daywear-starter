import { useEffect, useRef, useState } from 'react';
import type { Garment } from '../lib/demo-types';
import { garmentHoverOrder, garmentRotation } from '../lib/garment-rotation';
import { type GarmentBounds, garmentFrameLayout, transparentGarmentBounds } from '../lib/garment-framing';
import { Icon } from './Icon';

type Frame = { index:number; image:string; label:string; estimated:boolean; bounds:GarmentBounds|null };

function measureFrame(image:HTMLImageElement):GarmentBounds|null {
  try {
    const scale=Math.min(1,256/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)return null;
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return transparentGarmentBounds(context.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
  } catch { return null; }
}

export function GarmentCardImage({garment,hovered}:{garment:Garment;hovered:boolean}) {
  const stage=useRef<HTMLSpanElement>(null);
  const frameRef=useRef<HTMLImageElement>(null);
  const [size,setSize]=useState({width:0,height:0});
  const [baseBounds,setBaseBounds]=useState<GarmentBounds|null>(null);
  const [failed,setFailed]=useState(false);
  const [frames,setFrames]=useState<Frame[]>([]);
  const [current,setCurrent]=useState<Frame|null>(null);
  const [shown,setShown]=useState<Frame|null>(null);
  const baseImage=garment.thumbnailImage??garment.image;
  const rotation=garmentRotation(garment);
  const viewKey=JSON.stringify(rotation.views.filter(view=>view.image).map(view=>({index:view.index,image:view.image!,label:view.label,estimated:view.estimated})));

  useEffect(()=>{
    setBaseBounds(null);setFailed(false);setFrames([]);setCurrent(null);setShown(null);
  },[baseImage,viewKey]);
  useEffect(()=>{
    if(!stage.current)return;
    const observer=new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));
    observer.observe(stage.current);
    return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!hovered||frames.length)return;
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    if(motion.matches)return;
    let cancelled=false;
    const cleanups:(()=>void)[]=[];
    const views=JSON.parse(viewKey) as Omit<Frame,'bounds'>[];
    // Measure the whole sequence before turning, so its scale stays constant.
    void Promise.all(views.map(view=>new Promise<Frame|null>(resolve=>{
      const image=new Image();
      let settled=false;
      const finish=(frame:Frame|null)=>{if(settled)return;settled=true;clearTimeout(timeout);image.onload=null;image.onerror=null;resolve(frame)};
      const timeout=setTimeout(()=>finish(null),5000);
      cleanups.push(()=>finish(null));
      image.onload=async()=>{
        try { await image.decode(); } catch { /* A loaded image can still be displayed. */ }
        if(!settled)finish({...view,bounds:measureFrame(image)});
      };
      image.onerror=()=>finish(null);
      image.src=view.image;
    }))).then(loaded=>{if(!cancelled)setFrames(loaded.filter((frame):frame is Frame=>Boolean(frame)))});
    return()=>{cancelled=true;for(const cleanup of cleanups)cleanup()};
  },[hovered,viewKey,frames.length]);
  useEffect(()=>{
    if(!current){setShown(null);return}
    let cancelled=false;
    const node=frameRef.current;
    const reveal=()=>{if(!cancelled)setShown(current)};
    if(!node){reveal();return}
    if(node.getAttribute('src')!==current.image) node.src=current.image;
    if(node.decode) void node.decode().then(reveal).catch(reveal);
    else if(node.complete) reveal();
    else node.onload=reveal;
    return()=>{cancelled=true};
  },[current]);
  useEffect(()=>{
    setCurrent(null);
    if(!hovered||new Set(frames.map(frame=>frame.image)).size<2)return;
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    const ordered=garmentHoverOrder(frames,rotation.count);
    let position=0;
    let timer:ReturnType<typeof setTimeout>;
    const advance=()=>{setCurrent(ordered[position]);position=(position+1)%ordered.length;timer=setTimeout(advance,420)};
    const stop=()=>{clearTimeout(timer);setCurrent(null)};
    const resume=()=>{stop();if(!motion.matches&&!document.hidden)timer=setTimeout(advance,250)};
    resume();
    motion.addEventListener('change',resume);
    document.addEventListener('visibilitychange',resume);
    return()=>{stop();motion.removeEventListener('change',resume);document.removeEventListener('visibilitychange',resume)};
  },[hovered,frames,rotation.count]);

  const frame=hovered?shown:null;
  const sequence=[baseBounds,...frames.map(view=>view.bounds)].filter((value):value is GarmentBounds=>Boolean(value));
  const layoutFor=(next:GarmentBounds|null)=>next&&size.width&&size.height?garmentFrameLayout(next,sequence,size.width,size.height,12,garment.category==='Shoes'||garment.category==='Accessories'?'longest-side':'height'):undefined;
  const baseLayout=layoutFor(baseBounds);
  const frameLayout=frame?layoutFor(frame.bounds):undefined;
  return <span ref={stage} className="garment-card-image">
    <img className="garment-card-base" src={baseImage} alt={frame?`${garment.name}, ${frame.label}${frame.estimated?' (AI-estimated)':''}`:garment.name}
      loading="lazy" decoding="async" data-aligned={Boolean(baseLayout)} data-reframing={hovered&&frames.length>0&&!shown} style={{...baseLayout,visibility:failed?'hidden':undefined,opacity:frame?0:1}}
      onLoad={event=>{
        const node=event.currentTarget;
        void node.decode?.().catch(()=>undefined);
        setBaseBounds(measureFrame(node));
      }}
      onError={()=>setFailed(true)}/>
    <img ref={frameRef} className="garment-card-frame" src={current?.image??shown?.image??baseImage} alt="" aria-hidden="true"
      loading="eager" decoding="async" data-aligned={Boolean(frameLayout)} style={{...frameLayout,opacity:frame?1:0,visibility:frame?undefined:'hidden'}}
      onError={()=>{setCurrent(null);setShown(null)}}/>
    {failed&&<span className="garment-card-image-unavailable"><Icon name="camera" size={24}/><strong>{garment.name}</strong><small>Photo unavailable</small></span>}
    {frame&&<span className="garment-hover-view" aria-hidden="true">{frame.label}{frame.estimated?' · AI-estimated':''}</span>}
  </span>;
}
