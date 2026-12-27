import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { TopActions, CategoryNav, SearchField, GarmentCard, EmptyWardrobe, Button, type SurfaceProps } from './shared';
import { DaywearBrand } from '../components/DaywearBrand';
import { Icon } from '../components/Icon';
import { FittingRoom } from '../components/FittingRoom';
import '../atelier-refinements.css';
import '../wardrobe-experience.css';
import '../daywear-system.css';
import '../sidebar-workspace.css';

export function VariantA(props: SurfaceProps) {
  const { demo, open, inspect, myCloset, privateLibrary, embedded, fitRequest, wardrobeRequest, catalogStatus, refreshCatalog } = props;
  const personal = myCloset || privateLibrary;
  const [mobileWorkspace, setMobileWorkspace] = useState<'wardrobe'|'fit'>('wardrobe');
  const wardrobeScroll = useRef(0);
  const previousWorkspace = useRef<'wardrobe'|'fit'>('wardrobe');
  const [addOpen,setAddOpen] = useState(false);
  const addMenu = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const addMenuId = useId();
  const selectedPieces = demo.allGarments.filter(piece=>demo.selectedIds.includes(piece.id));
  const showFit = () => {
    if (mobileWorkspace === 'wardrobe') wardrobeScroll.current = window.scrollY;
    setMobileWorkspace('fit');
    setWardrobeOpen(false);
  };
  useEffect(()=>{if(fitRequest){if(previousWorkspace.current==='wardrobe')wardrobeScroll.current=window.scrollY;setMobileWorkspace('fit');setWardrobeOpen(false)}},[fitRequest]);
  useEffect(()=>{
    if(previousWorkspace.current===mobileWorkspace)return;
    previousWorkspace.current=mobileWorkspace;
    if(window.innerWidth>900)return;
    const frame=window.requestAnimationFrame(()=>{
      window.scrollTo({top:mobileWorkspace==='wardrobe'?wardrobeScroll.current:0,behavior:'instant'});
      if(mobileWorkspace==='fit')document.getElementById('your-fit-heading')?.focus({preventScroll:true});
    });
    return()=>window.cancelAnimationFrame(frame);
  },[mobileWorkspace]);
  useEffect(()=>{
    if(!addOpen)return;
    const outside=(event:PointerEvent)=>{if(!addMenu.current?.contains(event.target as Node))setAddOpen(false)};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setAddOpen(false);addButton.current?.focus()}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
  },[addOpen]);
  const addAction=(name:'capture'|'link'|'inspiration')=>{setAddOpen(false);addButton.current?.focus();open(name)};
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  const [fittingWidth, setFittingWidth] = useState(310);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [resizing, setResizing] = useState(false);
  const [showSamples,setShowSamples]=useState(false);
  const collectionPieces=personal?demo.allGarments.filter(piece=>piece.source!=='sample'):demo.allGarments;
  const collectionCount=(value:'all'|'owned'|'wishlist')=>collectionPieces.filter(piece=>value==='all'||(piece.wardrobeStatus??'owned')===value).length;
  const hasPersonal=demo.allGarments.some(piece=>piece.source!=='sample');
  const [color,setColor]=useState('');
  const [brand,setBrand]=useState('');
  useEffect(()=>{if(wardrobeRequest){setColor('');setBrand('');setShowSamples(true);setMobileWorkspace('wardrobe')}},[wardrobeRequest]);
  const colors=[...new Set(demo.allGarments.map(g=>g.color))].sort();
  const brands=[...new Set(demo.allGarments.flatMap(g=>g.brand?[g.brand]:[]))].sort();
  const visible=demo.garments.filter(g=>(!personal&&!hasPersonal||showSamples||g.source!=='sample')&&(!color||g.color===color)&&(!brand||g.brand===brand));
  const collectionTitle = demo.wardrobeFilter === 'wishlist' ? 'Wishlist' : demo.wardrobeFilter === 'owned' ? 'My Closet' : myCloset ? 'Your collection' : 'Your wardrobe';
  const drag = useRef<{ x: number; width: number } | null>(null);
  const maxWidth = Math.max(280, Math.min(680, viewportWidth - (wardrobeOpen ? 195 : 0) - 430));
  const width = Math.max(280, Math.min(maxWidth, fittingWidth));
  const clampWidth = (value:number) => Math.max(280, Math.min(maxWidth, value));
  useEffect(()=>{const update=()=>{setViewportWidth(window.innerWidth);if(window.innerWidth<=900)setWardrobeOpen(false)};window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update)},[]);
  return <div className={`atelier atelier-refined wardrobe-experience ${personal?'my-closet':''} ${embedded?'sidebar-workspace':''}`}>
    <header className="atelier-header"><div className="closet-brand"><DaywearBrand/>{!privateLibrary&&!embedded&&<nav className="closet-versions" aria-label="Wardrobe workspace"><a href="/" aria-current={!myCloset?'page':undefined}>Wardrobe</a><a href="/?closet=my" aria-current={myCloset?'page':undefined}>My Closet</a></nav>}</div><TopActions {...props}/></header>
    <nav className="daily-workspace-nav" aria-label="DayWear workspace"><button aria-pressed={mobileWorkspace==='wardrobe'} onClick={()=>setMobileWorkspace('wardrobe')}>Wardrobe</button><button aria-pressed={mobileWorkspace==='fit'} onClick={showFit}>Your fit{demo.selectedIds.length?` · ${demo.selectedIds.length}`:''}</button><button onClick={()=>open('looks')}>Saved fits{demo.looks.length?` · ${demo.looks.length}`:''}</button></nav>
    <div className={`atelier-body ${wardrobeOpen?'wardrobe-open':'wardrobe-closed'}`} data-workspace={mobileWorkspace} data-has-fit-tray={mobileWorkspace==='wardrobe'&&selectedPieces.length>0} data-resizing={resizing} style={{'--fitting-width':`${width}px`} as CSSProperties}>
      <aside className={`atelier-nav ${wardrobeOpen?'':'is-collapsed'}`} id="wardrobe-navigation" inert={!wardrobeOpen} aria-hidden={!wardrobeOpen}><div className="wardrobe-nav-heading"><p className="eyebrow">Filter your wardrobe</p><button className="icon-button" aria-label="Close filters" onClick={()=>setWardrobeOpen(false)}><Icon name="close" size={15}/></button></div><div className="wardrobe-nav-content"><div className="wardrobe-status-nav" aria-label="Wardrobe collection">{(['all','owned','wishlist'] as const).map(value=><button key={value} aria-pressed={demo.wardrobeFilter===value} onClick={()=>demo.setWardrobeFilter(value)}>{value==='all'?'Everything':value==='owned'?(myCloset?'My Closet':'Owned'):'Wishlist'}<small>{collectionCount(value)}</small></button>)}</div><CategoryNav demo={demo}/><div className="wardrobe-filters" id="wardrobe-filters"><label>Color<select value={color} onChange={e=>setColor(e.target.value)}><option value="">All colors</option>{colors.map(value=><option key={value}>{value}</option>)}</select></label><label>Brand<select value={brand} onChange={e=>setBrand(e.target.value)}><option value="">All brands</option>{brands.map(value=><option key={value}>{value}</option>)}</select></label></div></div></aside>
      <main className="atelier-main">
        <div className="wardrobe-page-heading"><div className="closet-title"><h1>{collectionTitle}</h1><span className="result-count">{visible.length} pieces</span></div><div className="add-actions"><Button onClick={()=>open('review')}>Review</Button><Button onClick={()=>open('style')}>Style</Button><Button onClick={()=>open('gaps')}>Gaps &amp; Shop</Button><div className="desktop-saved-fits"><Button icon="save" onClick={()=>open('looks')}>Saved fits{demo.looks.length>0?` · ${demo.looks.length}`:''}</Button></div><div className="wardrobe-add-menu" ref={addMenu}><button ref={addButton} type="button" className="button primary" aria-expanded={addOpen} aria-controls={addMenuId} onClick={()=>setAddOpen(value=>!value)}><Icon name="plus" size={15}/>Add</button>{addOpen&&<div className="wardrobe-add-options" id={addMenuId} aria-label="Add to your wardrobe"><button type="button" onClick={()=>addAction('capture')}><Icon name="plus" size={16}/><span>Add pieces<small>Photos or screenshots</small></span></button><button type="button" onClick={()=>addAction('link')}><Icon name="link" size={16}/><span>Add a link<small>Import from a retailer</small></span></button><button type="button" onClick={()=>addAction('inspiration')}><Icon name="camera" size={16}/><span>Inspiration<small>Keep a reference for a look</small></span></button></div>}</div></div></div>
        {myCloset&&!privateLibrary&&<div className="recording-status"><p role="status">{catalogStatus==='loading'?'Loading your collections…':catalogStatus==='error'?'A collection is unavailable. Saved pieces are still here.':demo.allGarments.length?'Your recorded pieces and wishlist. Open a piece to inspect its views and details.':'Your recording is being reviewed. Pieces will appear here as they are ready.'}</p><Button onClick={refreshCatalog} disabled={catalogStatus==='loading'}>Refresh pieces</Button></div>}
        <div className="closet-toolbar"><SearchField demo={demo}/>{personal&&<div className="collection-segmented" role="group" aria-label="Collections">{(['all','owned','wishlist'] as const).map(value=><button key={value} type="button" className={`button ${demo.wardrobeFilter===value?'primary':''}`} aria-pressed={demo.wardrobeFilter===value} onClick={()=>demo.setWardrobeFilter(value)}>{value==='all'?'Everything':value==='owned'?'My Closet':'Wishlist'} <small>{collectionCount(value)}</small></button>)}</div>}{hasPersonal&&!personal&&<button className="button" aria-pressed={showSamples} onClick={()=>setShowSamples(value=>!value)}>{showSamples?'Hide samples':'Show samples'}</button>}<button className="button filter-trigger" aria-expanded={wardrobeOpen} aria-controls="wardrobe-navigation" onClick={()=>setWardrobeOpen(v=>!v)}><Icon name="menu" size={14}/>Filters{(color||brand||demo.selectedCategories.length>0)&&<span> · {demo.selectedCategories.length+[color,brand].filter(Boolean).length}</span>}</button></div>
        {(color||brand||demo.selectedCategories.length>0)&&<div className="active-refinements" aria-label="Active filters">{demo.selectedCategories.map(category=><button key={category} onClick={()=>demo.toggleCategory(category)}>{category}{demo.categorySubtypes[category]?` / ${demo.categorySubtypes[category]}`:''}<Icon name="close" size={12}/></button>)}{color&&<button onClick={()=>setColor('')}>{color}<Icon name="close" size={12}/></button>}{brand&&<button onClick={()=>setBrand('')}>{brand}<Icon name="close" size={12}/></button>}<span>{visible.length} pieces</span></div>}
        <div className="garment-grid" key={`${demo.selectedCategories.join(',')}:${JSON.stringify(demo.categorySubtypes)}:${demo.query}`}>{visible.map((garment,index)=><GarmentCard key={garment.id} garment={garment} demo={demo} inspect={inspect} index={index}/>)}</div>
        {!visible.length&&(!myCloset||demo.allGarments.length>0)&&(color||brand?<div className="empty-wardrobe"><p>No pieces match these filters.</p><Button onClick={()=>{setColor('');setBrand('')}}>Clear color and brand</Button></div>:<EmptyWardrobe demo={demo}/>)}

      </main>
      <div className="fitting-resize-handle" role="separator" aria-label="Resize fitting room" aria-orientation="vertical" aria-valuemin={280} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={`${width} pixels wide`} tabIndex={0}
        onPointerDown={event=>{event.preventDefault();drag.current={x:event.clientX,width};event.currentTarget.setPointerCapture(event.pointerId);setResizing(true)}}
        onPointerMove={event=>{if(drag.current)setFittingWidth(clampWidth(drag.current.width+drag.current.x-event.clientX))}}
        onPointerUp={event=>{drag.current=null;setResizing(false);event.currentTarget.releasePointerCapture(event.pointerId)}}
        onLostPointerCapture={()=>{drag.current=null;setResizing(false)}}
        onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();setFittingWidth(event.key==='Home'?280:event.key==='End'?maxWidth:clampWidth(width+(event.key==='ArrowLeft'?16:-16)))}}}><span/><small>Drag to resize</small></div>
      <FittingRoom demo={demo} open={open}/>
    </div>
    {mobileWorkspace==='wardrobe'&&selectedPieces.length>0&&<aside className="current-fit-tray" aria-label="Current fit"><div className="current-fit-thumbnails" aria-hidden="true">{selectedPieces.slice(0,3).map(piece=><img key={piece.id} src={piece.thumbnailImage??piece.image} alt=""/>)}{selectedPieces.length>3&&<span>+{selectedPieces.length-3}</span>}</div><div className="current-fit-summary"><strong>Your fit</strong><span>{selectedPieces.length} {selectedPieces.length===1?'piece':'pieces'} selected</span></div><button type="button" className="button primary" onClick={showFit}>View fit<Icon name="right" size={14}/></button></aside>}
  </div>;
}

