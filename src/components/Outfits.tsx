import { useEffect, useState } from 'react';
import { Heart, Pencil } from 'lucide-react';
import type { DemoLook, Garment } from '../lib/demo-types';
import { fetchPlatformImageBlobUrl, getPlatformAuthTokenProvider } from '../lib/platform-client';
import { angles } from '../prototypes/shared';
import { Icon } from './Icon';
import './Outfits.css';
import './outfit-preview.css';
import './SavedLooks.css';

type LookPatch={name?:string;note?:string;favorite?:boolean};
type Props={looks:DemoLook[];garments:Garment[];onLoad?:(look:DemoLook)=>void;onShare?:(look:DemoLook)=>void;onInspect?:(garment:Garment)=>void;onUpdate?:(look:DemoLook,patch:LookPatch)=>void;onRemove?:(look:DemoLook)=>void;onFeedback?:(look:DemoLook,verdict:'liked'|'swapped'|'rejected')=>void};

function LookDetails({look,onUpdate}:{look:DemoLook;onUpdate?:Props['onUpdate']}){
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState(look.name);
  const [note,setNote]=useState(look.note??'');
  if(editing&&onUpdate)return <form className="saved-look-editor" onSubmit={event=>{event.preventDefault();if(!name.trim())return;onUpdate(look,{name:name.trim(),note:note.trim()});setEditing(false)}}>
    <label>Fit name<input autoFocus value={name} maxLength={120} onChange={event=>setName(event.target.value)} required/></label>
    <label>Your notes<textarea value={note} maxLength={1000} rows={3} placeholder="What do you like about this combination?" onChange={event=>setNote(event.target.value)}/></label>
    <div><button className="button primary" type="submit" disabled={!name.trim()}>Save details</button><button className="button" type="button" onClick={()=>setEditing(false)}>Cancel</button></div>
  </form>;
  return <div className="saved-look-details">{look.note&&<p>{look.note}</p>}{onUpdate&&<button className="saved-look-edit" onClick={()=>{setName(look.name);setNote(look.note??'');setEditing(true)}}><Pencil size={13}/>Edit name & notes</button>}</div>;
}
function DecodedLookImage({src,alt,className,onError}:{src:string;alt:string;className:string;onError:()=>void}){
  const [shown,setShown]=useState(src);
  useEffect(()=>{
    if(src===shown)return;
    let cancelled=false;
    const image=new Image();
    image.src=src;
    const reveal=()=>{if(!cancelled)setShown(src)};
    if(image.decode) void image.decode().then(reveal).catch(reveal);
    else if(image.complete) reveal();
    else image.onload=reveal;
    return()=>{cancelled=true};
  },[src,shown]);
  return <img className={className} src={shown} alt={alt} onError={onError}/>;
}
function SavedFitThumbnail({look,garments}:{look:DemoLook;garments:Garment[]}) {
  const preview=look.frames?.find(view=>view.angle===0)??look.frames?.[0];
  const [failedPreview,setFailedPreview]=useState<string|null>(null);
  const pieces=look.pieces?.length?look.pieces:garments.filter(piece=>look.itemIds.includes(piece.id));
  return <span className="saved-fit-thumbnail" aria-hidden="true">
    {preview&&failedPreview!==preview.url?<img src={preview.url} alt="" width={100} height={86} onError={()=>setFailedPreview(preview.url)}/>:pieces.length?<span className="saved-fit-thumbnail-pieces">{pieces.slice(0,3).map(piece=><img key={piece.id} src={piece.image} alt="" width={40} height={74}/>)}</span>:<Icon name="hanger"/>}
  </span>;
}
export function Outfits({looks,garments,onLoad,onShare,onInspect,onUpdate,onRemove,onFeedback}:Props){
  const [query,setQuery]=useState('');
  const [favoritesOnly,setFavoritesOnly]=useState(false);
  const visibleLooks=looks.filter(entry=>{const pieces=entry.pieces??garments.filter(piece=>entry.itemIds.includes(piece.id));return (!favoritesOnly||entry.favorite)&&[entry.name,entry.note??'',...pieces.map(piece=>`${piece.name} ${piece.color}`)].join(' ').toLowerCase().includes(query.trim().toLowerCase())}).reverse();
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [selectedAngle,setSelectedAngle]=useState(0);
  const [failedUrl,setFailedUrl]=useState<string|null>(null);
  const [authFlatlay,setAuthFlatlay]=useState<{source:string;blobUrl:string}|null>(null);
  const index=Math.max(0,visibleLooks.findIndex(look=>look.id===selectedId));
  const look=visibleLooks[index];
  const frames=[...new Map((look?.frames??[]).filter(frame=>Number.isInteger(frame.angle)&&frame.angle>=0&&frame.angle<8&&frame.url).map(frame=>[frame.angle,frame])).values()].sort((a,b)=>a.angle-b.angle);
  const frame=frames.find(item=>item.angle===selectedAngle)??frames[0];
  const pieces=look?(look.pieces??garments.filter(garment=>look.itemIds.includes(garment.id))):[];
  const flatlaySource=look?.flatlayUrl;
  useEffect(()=>{
    if(!flatlaySource||!flatlaySource.startsWith('/api/v1/')||!getPlatformAuthTokenProvider()){
      setAuthFlatlay(null);
      return;
    }
    const controller=new AbortController();
    let createdUrl:string|null=null;
    void fetchPlatformImageBlobUrl(flatlaySource,controller.signal).then(blobUrl=>{
      if(controller.signal.aborted){if(blobUrl)URL.revokeObjectURL(blobUrl);return;}
      if(!blobUrl){setFailedUrl(flatlaySource);setAuthFlatlay(null);return;}
      createdUrl=blobUrl;
      setAuthFlatlay({source:flatlaySource,blobUrl});
    }).catch(()=>{if(!controller.signal.aborted){setFailedUrl(flatlaySource);setAuthFlatlay(null);}});
    return()=>{controller.abort();if(createdUrl)URL.revokeObjectURL(createdUrl);};
  },[flatlaySource]);
  const resolvedFlatlayUrl=flatlaySource&&(authFlatlay?.source===flatlaySource?authFlatlay.blobUrl:flatlaySource);
  const select=(next:number)=>{setSelectedId(visibleLooks[(next+visibleLooks.length)%visibleLooks.length].id);setSelectedAngle(0);setFailedUrl(null)};
  const turn=(direction:number)=>{if(frames.length)setSelectedAngle(frames[(frames.indexOf(frame)+direction+frames.length)%frames.length].angle)};
  if(!looks.length)return <section className="outfits outfits-empty"><Icon name="save" size={32}/><h3>A place for your next favorite.</h3><p>Save a combination from Your Fit. Generate a preview whenever you want.</p></section>;
  return <section className="saved-look-gallery" aria-label="Your saved outfits">
    <div className="saved-look-toolbar"><label className="saved-look-search"><Icon name="search" size={16}/><input aria-label="Search saved fits" placeholder="Find a fit or piece" value={query} onChange={event=>setQuery(event.target.value)}/></label><button className="saved-look-favorites" aria-pressed={favoritesOnly} onClick={()=>setFavoritesOnly(!favoritesOnly)}><Heart size={15} fill={favoritesOnly?'currentColor':'none'}/>Favorites</button></div>
    {!look?<div className="saved-look-no-results"><h3>No fits found.</h3><button className="button" onClick={()=>{setQuery('');setFavoritesOnly(false)}}>Show all fits</button></div>:<>
    {visibleLooks.length>1&&<div className="saved-fit-shelf" role="group" aria-label="Choose a saved fit">{visibleLooks.map((entry,i)=><button key={entry.id} type="button" aria-label={`Open saved fit ${entry.name}`} aria-pressed={look.id===entry.id} onClick={()=>select(i)}><SavedFitThumbnail look={entry} garments={garments}/><span className="saved-fit-shelf-name">{entry.name}</span>{entry.favorite&&<Heart className="saved-fit-shelf-favorite" size={12} fill="currentColor" aria-label="Favorite"/>}</button>)}</div>}
    <div className="saved-look-heading"><div><p className="eyebrow">{look.createdBy&&look.createdBy!=='owner'?`Agent suggestion · ${look.createdBy}`:'Your look book'}</p><h3>{look.name}</h3>{look.createdBy&&look.createdBy!=='owner'&&<div className="platform-pill-row"><span className="platform-pill agent-badge">Agent proposal</span>{look.status&&<span className="platform-pill">{look.status}</span>}{look.context?.place&&<span className="platform-pill">{look.context.place}</span>}{look.context?.weather?.temp_f!==undefined&&<span className="platform-pill">{look.context.weather.temp_f}°F</span>}</div>}</div><div className="saved-look-heading-controls">{onUpdate&&<button className="saved-look-heart" aria-label={look.favorite?"Remove fit from favorites":"Favorite fit"} aria-pressed={Boolean(look.favorite)} onClick={()=>onUpdate(look,{favorite:!look.favorite})}><Heart size={20} fill={look.favorite?'currentColor':'none'}/></button>}<div className="saved-look-paging"><button aria-label="Previous outfit" disabled={visibleLooks.length<2} onClick={()=>select(index-1)}><Icon name="left"/></button><span>{index+1} / {visibleLooks.length}</span><button aria-label="Next outfit" disabled={visibleLooks.length<2} onClick={()=>select(index+1)}><Icon name="right"/></button></div></div></div>
    <div className="saved-look-content">
      <div className="saved-look-stage" role="group" aria-label="Outfit preview. Use arrow keys to rotate available views." tabIndex={0} onKeyDown={event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();event.stopPropagation();turn(event.key==='ArrowLeft'?-1:1)}}}>
        {frame&&failedUrl!==frame.url?<DecodedLookImage className="saved-look-model" src={frame.url} alt={`${look.name}, ${angles[frame.angle]} view`} onError={()=>setFailedUrl(frame.url)}/>:resolvedFlatlayUrl&&failedUrl!==look.flatlayUrl?<DecodedLookImage className="saved-look-model" src={resolvedFlatlayUrl} alt={`${look.name} flat-lay preview`} onError={()=>setFailedUrl(look.flatlayUrl!)}/>:<div className="saved-look-flatlay" data-count={pieces.length}>{pieces.map(piece=><img key={piece.id} src={piece.image} alt={piece.name}/>)}{!pieces.length&&<p>Piece images are unavailable.</p>}</div>}
        {frames.length>1&&<><button className="saved-turn previous" aria-label="Previous angle" onClick={()=>turn(-1)}><Icon name="left"/></button><button className="saved-turn next" aria-label="Next angle" onClick={()=>turn(1)}><Icon name="right"/></button></>}
        <span className="saved-look-view-label">{frame?failedUrl===frame.url?'View unavailable':angles[frame.angle]:look.flatlayUrl?'Flat-lay preview':'Saved combination'}</span>
      </div>
      <aside className="saved-look-pieces">{(look.rationale||look.warnings?.length||onFeedback)&&<div className="outfit-agent-meta">{look.rationale&&<p className="platform-muted">{look.rationale}</p>}{!!look.warnings?.length&&<ul className="outfit-warning-list">{look.warnings.map(warning=><li key={warning}>{warning}</li>)}</ul>}{onFeedback&&<div className="outfit-feedback-bar" role="group" aria-label="Outfit feedback"><button type="button" className="button" onClick={()=>onFeedback(look,'liked')}>Keep</button><button type="button" className="button" onClick={()=>onFeedback(look,'swapped')}>Swap</button><button type="button" className="button" onClick={()=>onFeedback(look,'rejected')}>Reject</button></div>}</div>}<LookDetails key={look.id} look={look} onUpdate={onUpdate}/><p className="eyebrow">In this fit</p>{pieces.map(piece=><button key={piece.id} className="saved-look-piece" onClick={()=>onInspect?.(piece)} disabled={!onInspect}><img src={piece.image} alt=""/><span><strong>{piece.name}</strong><small>{piece.color}</small><em>{piece.wardrobeStatus==='wishlist'?'Wishlist':'Owned'}</em></span>{onInspect&&<Icon name="right" size={14}/>}</button>)}<div className="saved-look-actions">{onLoad&&!look.inspirationImage&&<button className="button primary" onClick={()=>onLoad(look)}>Use these pieces</button>}{onShare&&<button className="button" onClick={()=>onShare(look)}><Icon name="link" size={15}/>Share fit</button>}{frame&&failedUrl!==frame.url&&<a className="button" href={frame.url} download={`daywear-${look.id}-${frame.angle}.${frame.mimeType==='image/png'?'png':frame.mimeType==='image/webp'?'webp':'jpg'}`}>Download view</a>}</div><p className="saved-look-note">{frames.length?`${frames.length} saved ${frames.length===1?'view':'views'} · no generation needed to revisit`:'A saved combination. No image generation used.'}</p>{onRemove&&<button className="saved-look-delete" onClick={()=>{if(window.confirm(`Delete “${look.name}” and its saved previews? Your wardrobe pieces will stay.`))onRemove(look)}}>Delete saved fit</button>}</aside>
    </div>
    {frames.length>1&&<div className="saved-look-angles" role="group" aria-label="Saved angles">{frames.map(view=><button key={view.angle} aria-pressed={view.angle===frame.angle} onClick={()=>setSelectedAngle(view.angle)}>{angles[view.angle]}</button>)}</div>}

    </>}
  </section>;
}
