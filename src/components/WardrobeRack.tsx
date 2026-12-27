import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Garment, DemoController } from '../lib/demo-types';
import './WardrobeRack.css';

const hangingViews: Record<string, {width:number;height:number;frames:{x:number;y:number;w:number;h:number;anchor:number}[]}> = {"video-5867-cream-ribbed-knit":{"width":2100,"height":749,"frames":[{"x":189,"y":21,"w":570,"h":692,"anchor":283.5},{"x":991,"y":21,"w":452,"h":702,"anchor":233.0},{"x":1748,"y":20,"w":125,"h":700,"anchor":55.0}]},"video-5867-navy-tee":{"width":1774,"height":887,"frames":[{"x":77,"y":17,"w":694,"h":830,"anchor":346.0},{"x":823,"y":17,"w":482,"h":841,"anchor":212.5},{"x":1459,"y":16,"w":170,"h":838,"anchor":81.5}]},"video-5867-white-tee":{"width":2172,"height":724,"frames":[{"x":233,"y":17,"w":572,"h":677,"anchor":284.0},{"x":987,"y":18,"w":416,"h":689,"anchor":216.0},{"x":1698,"y":15,"w":143,"h":692,"anchor":57.5}]},"video-5879-black-polo":{"width":2172,"height":724,"frames":[{"x":278,"y":14,"w":512,"h":686,"anchor":251.5},{"x":950,"y":14,"w":401,"h":694,"anchor":197.0},{"x":1647,"y":14,"w":144,"h":688,"anchor":71.5}]},"video-5879-striped-polo":{"width":2172,"height":724,"frames":[{"x":283,"y":17,"w":528,"h":673,"anchor":257.0},{"x":960,"y":17,"w":427,"h":689,"anchor":197.0},{"x":1652,"y":15,"w":151,"h":686,"anchor":63.0}]}};

const Shirt3DStudy = lazy(() => import('./Shirt3DStudy').then(module => ({ default: module.Shirt3DStudy })));

const clamp = (n:number,a:number,b:number) => Math.max(a,Math.min(b,n));
type Motion = { rail:number; velocity:number; target:number; pull:number; pullTarget:number; pullVelocity:number; sway:number; swayVelocity:number };
export function WardrobeRack({ garments, demo, inspect, allowStudy = true }: { garments: Garment[]; demo: DemoController; inspect: (piece: Garment) => void; allowStudy?: boolean }) {
  const pieces = Object.keys(hangingViews).flatMap(id=>garments.find(piece=>piece.id===id&&piece.wardrobeStatus!=='wishlist')??[]);
  const [compare3D, setCompare3D] = useState(false);
  const [picked,setPicked] = useState<string|null>(null);
  const [frame,setFrame] = useState({rail:Math.min(2, Math.max(0, pieces.length-1)),pull:0,sway:0});
  const [held,setHeld] = useState(false);
  const motion=useRef<Motion>({rail:Math.min(2, Math.max(0, pieces.length-1)),velocity:0,target:Math.min(2, Math.max(0, pieces.length-1)),pull:0,pullTarget:0,pullVelocity:0,sway:0,swayVelocity:0});
  const gesture=useRef<{x:number;y:number;rail:number;pull:number;lastX:number;time:number;mode:'pending'|'rail'|'pull';id:string;inspecting:boolean}|null>(null);
  const active=clamp(Math.round(frame.rail),0,pieces.length-1);
  const selected=pieces.find(p=>p.id===picked);
  useEffect(()=>{
    let raf=0,last=performance.now();
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick=(now:number)=>{
      const dt=Math.min((now-last)/1000,.025);last=now;
      const m=motion.current;
      m.target=clamp(m.target,0,Math.max(0,pieces.length-1));
      if(gesture.current?.mode!=='rail'){
        m.velocity+=(140*(m.target-m.rail)-22*m.velocity)*dt;
        m.rail+=m.velocity*dt;
      }
      if(gesture.current?.mode!=='pull'){
        m.pullVelocity+=(150*(m.pullTarget-m.pull)-23*m.pullVelocity)*dt;
        m.pull+=m.pullVelocity*dt;
      }
      m.swayVelocity+=(-90*m.sway-12*m.swayVelocity-m.velocity*12)*dt;
      m.sway+=m.swayVelocity*dt;
      if(reduced && !gesture.current){m.rail=m.target;m.pull=m.pullTarget;m.velocity=0;m.sway=0;}
      setFrame(previous=>Math.abs(previous.rail-m.rail)+Math.abs(previous.pull-m.pull)+Math.abs(previous.sway-m.sway)<.0005?previous:{rail:m.rail,pull:clamp(m.pull,0,1.04),sway:reduced?0:m.sway});
      raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);
  },[pieces.length]);
  function down(e:PointerEvent<HTMLDivElement>){
    if(e.button!==0 || (e.target as HTMLElement).closest('[data-control]'))return;
    const id=(e.target as HTMLElement).closest<HTMLElement>('[data-piece]')?.dataset.piece??'';
    gesture.current={x:e.clientX,y:e.clientY,lastX:e.clientX,time:e.timeStamp,rail:motion.current.rail,pull:motion.current.pull,mode:'pending',id,inspecting:motion.current.pullTarget===1};
    e.currentTarget.setPointerCapture(e.pointerId);setHeld(true);
  }
  function drag(e:PointerEvent<HTMLDivElement>){
    const g=gesture.current;if(!g)return;
    const dx=e.clientX-g.x,dy=e.clientY-g.y,m=motion.current;
    if(g.mode==='pending' && Math.hypot(dx,dy)>5){
      g.mode=g.id && (g.inspecting || Math.abs(dy)>Math.abs(dx)*.85)?'pull':'rail';
      if(g.mode==='pull'){setPicked(g.id);m.target=pieces.findIndex(p=>p.id===g.id);}
    }
    if(g.mode==='rail'){
      const next=clamp(g.rail-dx/110,-.25,pieces.length-1+.25);
      m.velocity=clamp(-(e.clientX-g.lastX)/Math.max(8,e.timeStamp-g.time)*1000/110,-7,7);
      m.rail=next;
    }else if(g.mode==='pull'){
      m.pull=clamp(g.pull+(g.inspecting?-dy:dy)/150,0,1);m.pullVelocity=0;
    }
    g.lastX=e.clientX;g.time=e.timeStamp;
  }
  function release(e:PointerEvent<HTMLDivElement>,cancel=false){
    const g=gesture.current;if(!g)return;
    const m=motion.current;
    if(cancel){m.target=Math.round(g.rail);m.pullTarget=g.inspecting?1:0;}
    else if(g.mode==='rail')m.target=clamp(Math.round(m.rail+m.velocity*.16),Math.max(0,Math.round(g.rail)-1),Math.min(pieces.length-1,Math.round(g.rail)+1));
    else if(g.mode==='pull')m.pullTarget=m.pull>.42?1:0;
    else if(g.id){setPicked(g.id);m.target=pieces.findIndex(p=>p.id===g.id);m.pullTarget=g.inspecting?0:1;}
    gesture.current=null;setHeld(false);
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  }
  const open=(id:string)=>{setPicked(id);motion.current.target=pieces.findIndex(p=>p.id===id);motion.current.pullTarget=1;};
  const close=()=>{motion.current.pullTarget=0;};
  const focus=selected && frame.pull>.06;
  if (compare3D) return <section className="dwrail-comparison">
    <header className="dwrail-comparison-heading"><div><h2>One shirt, two approaches</h2><p>Your plain blue tee. Compare the clothing detail and the movement.</p></div><button className="button" onClick={()=>setCompare3D(false)}>Back to rack</button></header>
    <div className="dwrail-comparison-columns">
      <section aria-label="Image shirt comparison"><h3>Hanging images</h3><p>Three saved views. Estimated from your shirt photo.</p><WardrobeRack garments={garments.filter(piece=>piece.id==='video-5867-navy-tee')} demo={demo} inspect={inspect} allowStudy={false}/></section>
      <section aria-label="3D shirt comparison"><h3>3D garment</h3><p>Continuous rotation. Approximate shape and fabric.</p><Suspense fallback={<p>Loading the 3D study…</p>}><Shirt3DStudy/></Suspense></section>
    </div>
  </section>;
  if (!pieces.length) return <section className="dwrail-prototype"><p className="dwrail-empty">The five-piece hanging study is not available for these filters. Switch to Grid to see your other pieces.</p></section>;
  return <section className="dwrail-prototype" aria-label="Interactive five-piece closet">
    <header className="dwrail-heading">{allowStudy&&import.meta.env.DEV&&pieces.some(piece=>piece.id==='video-5867-navy-tee')&&<button className="dwrail-study-button" onClick={()=>setCompare3D(true)}>Compare 3D shirt</button>}<span>{pieces.length} {pieces.length===1?'piece':'pieces'} on the rail</span><span>Drag to browse · Pull down to lift</span></header>
    <div className={`dwrail-stage ${held?'is-held':''}`} data-pull-progress={frame.pull.toFixed(2)} data-rail-position={frame.rail.toFixed(2)} onPointerDown={down} onPointerMove={drag} onPointerUp={e=>release(e)} onPointerCancel={e=>release(e,true)} onKeyDown={e=>{if(e.key==='Escape')close();}}>
      <div className="dwrail-rod" aria-hidden="true"/>
      {pieces.map((piece,index)=>{
        const isPicked=piece.id===picked,pull=isPicked?frame.pull:0;
        const sheet=hangingViews[piece.id];
        const distance=index-frame.rail;
        const spread=focus&&!isPicked?Math.sign(index-pieces.findIndex(p=>p.id===picked))*frame.pull*115:0;
        const view=pull>.68?0:pull>.1||Math.abs(distance)<.45?1:2;
        const crop=sheet.frames[view];
        const scale=280/Math.max(...sheet.frames.map(frame=>frame.h));
        return <button key={piece.id} data-piece={piece.id} data-view={view} className="dwrail-piece" aria-label={`Pull forward ${piece.name}`} aria-expanded={isPicked&&frame.pull>.5} onClick={e=>{if(e.detail===0)open(piece.id);}} style={{transform:`translateX(${distance*83+spread}px) translateY(${pull*36}px) scale(${1+pull*.12}) rotateZ(${clamp(frame.sway,-5,5)*(1-pull)}deg)`,zIndex:isPicked&&focus?30:15-Math.round(Math.abs(distance)),opacity:focus&&!isPicked?1-frame.pull*.3:1}}>
          <span className="dwrail-hanging-view" role="img" aria-label={`${piece.name}, estimated hanging view`} style={{left:140-crop.anchor*scale,top:0,width:crop.w*scale,height:crop.h*scale,backgroundImage:`url('/api/local-closet/hanging/${piece.id}')`,backgroundSize:`${sheet.width*scale}px ${sheet.height*scale}px`,backgroundPosition:`${-crop.x*scale}px ${-crop.y*scale}px`}}/>
        </button>;
      })}
    </div>
    <div className="dwrail-controls">
      <h3>{focus?selected?.name:pieces[active]?.name}</h3>
      <p>{focus?'Pull down to return, or press Escape':'Slide the hangers to find a piece'}</p>
      {focus&&selected?<div className="dwrail-actions"><button onClick={close}>Return to rail</button><button onClick={()=>inspect(selected)}>Details</button><button onClick={()=>demo.toggleGarment(selected.id)}>{demo.selectedIds.includes(selected.id)?'Remove from fit':'Add to fit'}</button></div>:<input aria-label="Browse clothing rail" type="range" min="0" max={Math.max(0,pieces.length-1)} step="1" value={active} onChange={e=>{motion.current.target=Number(e.target.value);close();}}/>}
    </div>
  </section>;
}
