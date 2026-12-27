import { useEffect, useRef, useId, useState, type ReactNode, type CSSProperties } from 'react';
import type { DemoController, Garment, Category } from '../lib/demo-types';
import { isSampleOutfit, subtypeOptions, matchesWardrobeFilter } from '../lib/demo-data';
import { Icon, type IconName } from '../components/Icon';
import './wishlist.css';
import { GarmentCardImage } from '../components/GarmentCardImage';
import LoadingState from '../components/beautiful-ui/loading-state';
import { ShoppingProgress } from '../components/ShoppingProgress';
import { AccountButton } from '../components/account-session';
export type ModalName = 'link'|'settings'|'looks'|'chatgpt'|'capture'|'reference'|'inspiration'|'review'|'style'|'gaps'|null;
export type SurfaceProps = { myCloset?:boolean; privateLibrary?:boolean; embedded?:boolean; fitRequest?:number; wardrobeRequest?:number; catalogStatus?:'loading'|'ready'|'error'; refreshCatalog?:()=>void; demo:DemoController; open:(name:ModalName)=>void; inspect:(garment:Garment)=>void };
export const categories:Category[]=['All','Tops','Layers','Bottoms','Shoes','Accessories'];
export const angles=['Front','Front right','Right','Back right','Back','Back left','Left','Front left'];
export const names={A:'Atelier',B:'Rail',C:'Daybook'};
export function Button({children,onClick,primary=false,icon,disabled=false,className=''}:{children:ReactNode;onClick?:()=>void;primary?:boolean;icon?:IconName;disabled?:boolean;className?:string}) {return <button type="button" className={`button ${primary?'primary':''} ${className}`} disabled={disabled} onClick={onClick}>{icon&&<Icon name={icon} size={16}/>}<span>{children}</span></button>}
export function IconButton({label,icon,onClick,className=''}:{label:string;icon:IconName;onClick:()=>void;className?:string}) {return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={onClick}><Icon name={icon}/></button>}
export function Brand(){return <span className="brand">daywear<span className="brand-period">.</span></span>}
export function TopActions({demo,open,myCloset,privateLibrary}:SurfaceProps){return <div className="top-actions"><ShoppingProgress demo={demo}/><AccountButton onClick={()=>open('settings')}/><button className="demo-mark" onClick={()=>open('settings')}>{privateLibrary?'Private wardrobe':myCloset?'On this device':'Sample workspace'}</button><IconButton label={demo.theme==='light'?'Use dark mode':'Use light mode'} icon={demo.theme==='light'?'moon':'sun'} onClick={demo.toggleTheme}/><IconButton label="Settings" icon="settings" onClick={()=>open('settings')}/></div>}
export function SearchField({demo}:{demo:DemoController}){return <label className="search-field"><Icon name="search" size={16}/><input aria-label="Search your wardrobe" placeholder="Find something to wear" value={demo.query} onChange={e=>demo.setQuery(e.target.value)}/>{demo.query&&<button aria-label="Clear search" onClick={()=>demo.setQuery('')}><Icon name="close" size={14}/></button>}</label>}
export function CategoryNav({demo,horizontal=false}:{demo:DemoController;horizontal?:boolean}) {
  const subtypeId=useId();
  const collection=demo.allGarments.filter(g=>matchesWardrobeFilter(g,demo.wardrobeFilter));
  const [expanded,setExpanded]=useState<Category[]>([]);
  useEffect(()=>{if(demo.category!=='All')setExpanded(current=>current.includes(demo.category)?current:[...current,demo.category]);},[demo.category]);
  return <nav aria-label="Clothing categories" className={`categories ${horizontal?'horizontal':''}`}>
    {categories.map(category=>{
      const subtypes=subtypeOptions(category,collection).filter(value=>value!=='All');
      const expandable=category!=='All'&&subtypes.length>1;
      const active=category==='All'?!demo.selectedCategories.length:demo.selectedCategories.includes(category);
      const isExpanded=expanded.includes(category);
      return <div className="category-group" key={category}>
        <div className="category-row"><button aria-pressed={active} onClick={()=>{demo.toggleCategory(category);if(expandable)setExpanded(current=>current.includes(category)?current:[...current,category]);}}>
          <span>{category==='All'?'All pieces':category}</span><small>{collection.filter(g=>category==='All'||g.category===category).length}</small>
        </button>{expandable&&<button className="category-expand" aria-label={`${isExpanded?'Collapse':'Expand'} ${category} styles`} aria-expanded={isExpanded} aria-controls={`${subtypeId}-${category}`} onClick={()=>setExpanded(current=>current.includes(category)?current.filter(value=>value!==category):[...current,category])}><Icon name="chevron" size={12}/></button>}</div>
        {expandable&&isExpanded&&<div id={`${subtypeId}-${category}`} className="category-subtypes" aria-label={`${category} styles`}>
          {subtypes.map(subtype=><button key={subtype} aria-pressed={active&&demo.categorySubtypes[category]===subtype} onClick={()=>demo.toggleCategorySubtype(category,subtype)}><span>{subtype}</span><small>{collection.filter(g=>g.category===category&&g.subtype===subtype).length}</small></button>)}
        </div>}
      </div>;
    })}
  </nav>;
}

export function GarmentCard({garment,demo,inspect,index=0}:{garment:Garment;demo:DemoController;inspect:(g:Garment)=>void;index?:number}) {
  const [hovered,setHovered]=useState(false);
  const selected=demo.selectedIds.includes(garment.id);
  const fitPieces=demo.selectedIds.filter(id=>id!==garment.id).map(id=>demo.allGarments.find(piece=>piece.id===id)).filter((piece):piece is Garment=>Boolean(piece));
  return <article className={`garment-card ${selected?'is-selected':''}`} style={{'--item-index':Math.min(index,6)} as CSSProperties}
    onPointerEnter={event=>{if(event.pointerType==='mouse')setHovered(true)}} onPointerLeave={()=>setHovered(false)}>
    <button className="garment-open" onClick={()=>inspect(garment)} aria-label={`View ${garment.name}`}>
      <GarmentCardImage garment={garment} hovered={hovered}/>
      {garment.wardrobeStatus==='wishlist'&&<span className="garment-wishlist-tag">Wishlist</span>}

      <span className="garment-name">{garment.name}</span><span className="garment-meta">{garment.brand || garment.color} · {garment.size || garment.category}</span>
      {garment.videoEvidence&&!garment.videoEvidence.preparedViews?.includes('front')&&<span className="garment-evidence">{garment.backImage?'Front + back':'Front recorded'}</span>}
    </button>
    <span className="garment-add-cluster">
      {fitPieces.length>0&&<span className="garment-fit-peek" aria-hidden="true">
        {fitPieces.slice(0,2).map((piece,position)=><span className="garment-fit-mini" key={piece.id} style={{'--peek-index':position} as CSSProperties}><img src={piece.thumbnailImage??piece.image} alt="" loading="lazy" onError={event=>{event.currentTarget.style.visibility='hidden';const fallback=event.currentTarget.nextElementSibling as HTMLElement|null;if(fallback)fallback.style.opacity='1'}}/><span>{piece.category}</span></span>)}
        <span className="garment-fit-peek-label">Your fit · {fitPieces.length} {fitPieces.length===1?'piece':'pieces'}</span>
      </span>}
      <button type="button" className="garment-add" onClick={()=>demo.toggleGarment(garment.id)} aria-label={`${selected?'Remove':'Add'} ${garment.name} ${selected?'from':'to'} outfit`} aria-pressed={selected}><Icon name={selected?'check':'plus'} size={16}/></button>
    </span>
  </article>;
}
export function Person({angle=0,large=false,completed=false}:{angle?:number;large?:boolean;completed?:boolean}){return <svg className={`person ${large?'person-large':''}`} role="img" aria-label={`Fictional sample model, ${angles[angle]} view`} viewBox={`${angle%4*313.5} ${Math.floor(angle/4)*610} 313.5 610`}><image href={completed?"/demo/person-turntable.png":"/demo/person-reference.png"} width="1254" height="1254"/></svg>}
export function AngleControls({demo}:{demo:DemoController}) {const id=useId();return <div className="rotation-control"><div className="rotation-caption"><label htmlFor={id}>Rotate view</label><output htmlFor={id}>{angles[demo.angle]}</output></div><input id={id} type="range" min="0" max="7" step="1" value={demo.angle} onChange={event=>demo.setAngle(Number(event.target.value))} aria-label="Rotate preview" aria-valuetext={angles[demo.angle]}/><div className="rotation-endpoints"><span>Front</span><span>Front left</span></div></div>}
export function JobProgress({demo}:{demo:DemoController}){if(!demo.job||demo.job.status!=='running')return null;return <div className="job-progress"><LoadingState label={demo.job.phase}/><div className="progress-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(demo.job.progress)} aria-label="Demo progress"><span style={{width:`${demo.job.progress}%`}}/></div><div className="progress-note"><span>Simulated demo sequence</span><button onClick={demo.cancelJob}>Cancel</button></div></div>}
export function OutfitActions({demo,open}:Pick<SurfaceProps,'demo'|'open'>){const running=demo.job?.status==='running';return <div className="outfit-actions"><Button primary icon="spark" disabled={!demo.selectedIds.length||running} onClick={demo.generate}>{running&&demo.job?.kind==='tryon'?'Preparing sample…':'Preview this outfit'}</Button>{demo.generated&&<Button icon="save" onClick={()=>{demo.saveLook();open('looks')}}>Save look</Button>}<p className="fine-print">{demo.generated&&!isSampleOutfit(demo.generatedItemIds)?"Preview shows the charcoal tee and gray joggers sample, not the pieces selected above.":"Fixed sample preview: charcoal tee + gray joggers."}</p></div>}
export function SelectedPieces({demo}:{demo:DemoController}){const pieces=demo.allGarments.filter(g=>demo.selectedIds.includes(g.id));return <div className="selected-pieces">{pieces.length?pieces.map(g=><button key={g.id} onClick={()=>demo.toggleGarment(g.id)} aria-label={`Remove ${g.name} from outfit`}><img src={g.image} alt=""/><span>{g.name}</span><Icon name="close" size={12}/></button>):<p className="selection-empty">Select pieces from your wardrobe to build your fit.</p>}</div>}
export function PreviewPanel({demo,open}:Pick<SurfaceProps,'demo'|'open'>){return <aside className="preview-panel"><div className="section-line"><span className="eyebrow">The fitting room</span><span className="tiny-label">Sample model</span></div><Person angle={demo.angle} completed={demo.generated}/><div className="person-caption"><span>{demo.generated?'Sample outfit preview':'Your starting point'}</span><span>{angles[demo.angle]}</span></div><AngleControls demo={demo}/><div className="selection-heading"><h3>Your Pieces</h3><span>{demo.selectedIds.length} pieces</span></div><SelectedPieces demo={demo}/><JobProgress demo={demo}/><OutfitActions demo={demo} open={open}/></aside>}
export function EmptyWardrobe({demo}:{demo:DemoController}){return <div className="empty-wardrobe"><Icon name="hanger" size={30}/><h3>A little room to breathe.</h3><p>{demo.query?'No pieces match that search.':'There are no pieces in this category yet.'}</p><Button onClick={()=>{demo.setQuery('');demo.setCategory('All');demo.setWardrobeFilter('all')}}>Show all pieces</Button></div>}
export function Modal({title,children,onClose,wide=false,className=''}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean;className?:string}){const titleId=useId();const ref=useRef<HTMLDialogElement>(null);const returnFocus=useRef<HTMLElement|null>(typeof document==='undefined'?null:document.activeElement as HTMLElement);useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>{dialog?.close();if(returnFocus.current?.isConnected)returnFocus.current.focus({preventScroll:true})}},[]);return <dialog ref={ref} aria-labelledby={titleId} className={`modal ${wide?'wide':''} ${className}`} onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}><header><h2 id={titleId}>{title}</h2><IconButton label="Close dialog" icon="close" onClick={onClose}/></header><div className="modal-body">{children}</div></dialog>}
