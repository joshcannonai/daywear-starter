import { useId, useRef, useState, type FormEvent } from 'react';
import type { DemoController, Garment, ShoppingSource, WardrobeStatus } from '../lib/demo-types';
import { Button, Modal } from '../prototypes/shared';
import { Icon } from './Icon';
import { ShoppingGlobe } from './beautiful-ui-shopping/ShoppingGlobe';
import './ProductDetails.css';
import { useGeneration } from '../lib/use-generation';
import { getMatchingGarments, matchReason } from '../lib/garment-matches';
import { garmentRotation, garmentRotationPosition } from '../lib/garment-rotation';
import { GarmentTurntable } from './GarmentTurntable';
import { PieceFitForm } from './FitProfile';
import { GarmentStructuredMetadata } from './PlatformPanels';



function formatRecordingTime(seconds:number) { return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`; }

function SourceRow({ source }: { source: ShoppingSource }) {
  const price = source.verified ? new Intl.NumberFormat('en-US', { style: 'currency', currency: source.price.currency }).format(source.price.amount) : 'Price unavailable';
  return <li className="product-source"><a href={source.url} target="_blank" rel="noopener noreferrer">
    <span className="product-source-name"><strong>{source.label}</strong><small>{source.verified ? `Checked ${new Date(source.checkedAt).toLocaleDateString()}` : 'Search destination · not a verified listing'}</small></span>
    <span className="product-source-price">{price}</span><Icon name="right" size={15} />
  </a></li>;
}

export function ProductDetails({ garment, demo, onClose }: { garment: Garment; demo: DemoController; onClose: () => void }) {
  const [history,setHistory]=useState<string[]>([garment.id]);
  const currentId=history[history.length-1];
  const item=demo.garments.find(entry=>entry.id===currentId)??garment;
  return <Modal title="Piece details" onClose={onClose} wide className="piece-explorer-modal">
    {history.length>1&&<button className="piece-back" onClick={()=>setHistory(items=>items.slice(0,-1))}><Icon name="left" size={14}/>Back to previous piece</button>}
    <ProductDetailsContent key={item.id} item={item} demo={demo} onInspect={next=>setHistory(items=>[...items,next.id])}/>
  </Modal>;
}

function ProductDetailsContent({ item, demo, onInspect }: { item: Garment; demo: DemoController; onInspect:(piece:Garment)=>void }) {
  const [angle, setAngle] = useState(0);
  const [referenceIndex, setReferenceIndex] = useState<number | null>(null);
  const references = [{view: item.sourceView || 'Primary', image: item.image}, ...(item.retailerImages ?? []).filter(reference => reference.image !== item.image)];
  const reference = referenceIndex === null ? undefined : references[referenceIndex];
  const currentItem=useRef(item);currentItem.current=item;
  const anglesGeneration=useGeneration({mode:'garment-angles',references:[],primaryId:null,garments:[item]},(_key,_ids,newAngle,blob)=>{
    const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string'){const angleImages={...currentItem.current.angleImages,[newAngle]:reader.result};currentItem.current={...currentItem.current,angleImages};demo.updateGarment(item.id,{angleImages})}};reader.readAsDataURL(blob);
  },{key:`garment-${item.id}`,frames:Object.entries(item.angleImages??{}).map(([view,url])=>({angle:Number(view),url:url!,mimeType:'image/png'}))});
  const generatingAngles=anglesGeneration.phase==='preparing'||anglesGeneration.phase==='generating';

  const rotation=garmentRotation(item);
  const selectedView=garmentRotationPosition(rotation,angle);
  const [includeWishlist, setIncludeWishlist] = useState(item.wardrobeStatus==='wishlist');
  const hasPersonal=demo.garments.some(piece=>piece.source!=='sample');
  const matches=getMatchingGarments(item,demo.garments.filter(piece=>(!hasPersonal||piece.source!=='sample')&&(includeWishlist||piece.wardrobeStatus!=='wishlist')));
  const [size, setSize] = useState(item.size ?? '');
  const [material, setMaterial] = useState(item.material);
  const [purchasedAt, setPurchasedAt] = useState(item.purchasedAt ?? '');
  const [wardrobeStatus, setWardrobeStatus] = useState<WardrobeStatus>(item.wardrobeStatus ?? 'owned');
  const [saved, setSaved] = useState(false);
  const formId = useId();
  const selected = demo.selectedIds.includes(item.id);
  const shopping = demo.shopping[item.id];
  const dirty = wardrobeStatus !== (item.wardrobeStatus ?? 'owned') || size !== (item.size ?? '') || material !== item.material || purchasedAt !== (item.purchasedAt ?? '');
  const save = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); demo.updateGarment(item.id, { size, material, purchasedAt, wardrobeStatus }); setSaved(true); };

  return <div className="product-details">
    <div className="piece-collection-switch" aria-label="Piece collection">{(['owned','wishlist'] as const).map(status=><button key={status} aria-pressed={(item.wardrobeStatus??'owned')===status} onClick={()=>{setWardrobeStatus(status);demo.updateGarment(item.id,{wardrobeStatus:status})}}>{status==='owned'?'In my wardrobe':'Wishlist'}</button>)}</div>
    <PieceFitForm garment={item} fit={demo.fitData?.pieces[item.id]} onSave={fit=>demo.savePieceFit(item.id,fit)}/>
    <GarmentStructuredMetadata garment={item}/>
    <div className="product-details-main">
      <section className="product-details-media" aria-label="Product views">
        <GarmentTurntable name={item.name} rotation={rotation} step={angle} reference={reference} onChange={next=>{setReferenceIndex(null);setAngle(next)}}/>
        {!!item.retailerImages?.length&&<section className="piece-reference-gallery" aria-label="Retailer reference photos"><h3>Reference photos</h3><p>Original retailer photos. Detail crops are separate from rotation views.</p><div>{references.map((photo,index)=><button key={photo.image} aria-label={`Show ${photo.view} reference`} aria-pressed={referenceIndex===index} onClick={()=>setReferenceIndex(index)}><img src={photo.image} alt="" loading="lazy"/><span>{photo.view}</span></button>)}</div></section>}
        <div className="product-details-view-actions"><span className="piece-view-count">{rotation.available} of {rotation.count} views available</span><Button primary icon={selected?'check':'plus'} onClick={()=>demo.toggleGarment(item.id)}>{selected?'In your fit':'Add to your fit'}</Button></div>
        {!reference&&item.videoEvidence?.preparedViews?.includes(selectedView.originalIndex===0?'front':'back')&&(selectedView.originalIndex===0||selectedView.originalIndex===4)&&<p className="fine-print">AI-prepared garment image. Shape and covered details are estimates; see original photos below.</p>}
        {!reference&&selectedView.estimated&&<p className="fine-print">AI-estimated views. Hidden details may differ from the real product.</p>}
        {rotation.count===8&&Object.keys(item.angleImages ?? {}).length < 8 && <div className="piece-angle-generation"><Button disabled={!item.backImage||generatingAngles||!anglesGeneration.configuration?.configured} onClick={()=>void anglesGeneration.generate('all')}>{generatingAngles?'Generating views…':'Generate other angles'}</Button>{generatingAngles&&<Button onClick={anglesGeneration.cancel}>Stop</Button>}<small>{anglesGeneration.configuration?.disabledReason ?? (item.backImage?'Six inferred views · up to $0.18. Original front and back stay unchanged.':'Add a back photo to generate six other angles.')}</small>{anglesGeneration.error&&<p role="alert">{anglesGeneration.error}</p>}</div>}
      </section>
      <section className="piece-matches" aria-labelledby={`${formId}-matches`}><div className="piece-matches-heading"><h3 id={`${formId}-matches`}>Wear it with</h3><p>Ideas based on your pieces’ color, material and style tags.</p></div>
        <label className="piece-match-wishlist"><input type="checkbox" checked={includeWishlist} onChange={event=>setIncludeWishlist(event.target.checked)}/>Include wishlist pieces</label>
        {matches.length?<div className="piece-match-grid">{matches.map(piece=>{const inFit=demo.selectedIds.includes(piece.id);return <article className="piece-match" key={piece.id}><button className="piece-match-open" onClick={()=>onInspect(piece)} aria-label={`View matching ${piece.name}`}><img src={piece.image} alt={piece.name}/><span>{piece.name}</span><small>{piece.wardrobeStatus==='wishlist'?'Wishlist':piece.category}</small></button><p className="piece-match-reason">{matchReason(item,piece)}</p><button className="piece-match-add" aria-label={`${inFit?'Remove':'Add'} matching ${piece.name} ${inFit?'from':'to'} your fit`} aria-pressed={inFit} onClick={()=>demo.toggleGarment(piece.id)}><Icon name={inFit?'check':'plus'} size={15}/></button></article>})}</div>:<p className="piece-match-empty">{includeWishlist?'Add pieces from other categories to see pairings here.':'Add owned pieces from other categories, or include your wishlist.'}</p>}
      </section>
    </div>
      <section className="product-details-info">
        <p className="eyebrow">{item.brand || item.category} / {item.subtype}</p><h2>{item.name}</h2><p className="product-details-color">{item.color}</p>
        <form id={formId} className="product-details-form" onSubmit={save}>
          <label>Collection<select value={wardrobeStatus} onChange={(event) => { setWardrobeStatus(event.target.value as WardrobeStatus); setSaved(false); }}><option value="owned">Owned</option><option value="wishlist">Wishlist</option></select></label>
          <label>Size<input value={size} maxLength={40} placeholder="Add size" onChange={(event) => { setSize(event.target.value); setSaved(false); }} /></label>
          <label>Material<input value={material} maxLength={120} placeholder="Add material" onChange={(event) => { setMaterial(event.target.value); setSaved(false); }} /></label>
          <label>Date purchased<input type="date" value={purchasedAt} onChange={(event) => { setPurchasedAt(event.target.value); setSaved(false); }} /></label>
          <div className="product-details-save"><button type="submit" className="button" disabled={!dirty}>Save details</button><span role="status">{saved && !dirty ? 'Saved' : 'Details are editable'}</span></div>
        </form>
        <p className="product-details-metadata-note">{item.source === 'photo' ? 'Details supplied by you. You can update them here.' : item.source==='video'?'Details from your recording. Unclear labels remain unconfirmed.':item.source==='link'?'Retailer details. Check the original listing for current availability.':'Sample names and material tags are illustrative.'}</p>
      </section>
    <section className="product-shopping" aria-labelledby={`${formId}-shopping`}>
      {item.sourceUrl&&<p><a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">View original {item.brand||'retailer'} listing ↗</a></p>}<div className="product-shopping-heading"><h3 id={`${formId}-shopping`}>Where to buy</h3><span>Search links</span></div>
      {shopping?.status === 'ready' ? <><ul className="product-sources">{shopping.sources.map((source) => <SourceRow key={source.id} source={source} />)}</ul><p className="product-shopping-disclosure">These links open searches. Availability and prices have not been checked.</p></> : shopping ? <div className="product-shopping-pending" role="status"><ShoppingGlobe size="large" /><div><strong>{shopping.status === 'queued' ? 'Shopping links queued' : 'Preparing search links'}</strong><p>Prepared once in the background. No live web search is running.</p></div></div> : <p className="product-shopping-disclosure">Shopping links are unavailable for this piece.</p>}
    </section>
    <details className="product-details-source"><summary>Source evidence</summary>{item.source==='link'&&<img src={item.image} alt="Original retailer product photograph" style={{maxWidth:200,maxHeight:240,objectFit:'contain'}}/>}{item.videoEvidence&&<div className="recording-evidence"><strong>{item.videoEvidence.recording}</strong><p>Front: {formatRecordingTime(item.videoEvidence.frontSeconds)}{item.videoEvidence.backSeconds!==undefined?` · Back: ${formatRecordingTime(item.videoEvidence.backSeconds)}`:''}</p>{item.videoEvidence.notes&&<p>{item.videoEvidence.notes}</p>}{item.videoEvidence.originalImages&&<div>{Object.entries(item.videoEvidence.originalImages).filter(([,url])=>url).map(([side,url])=><figure key={side} style={{display:'inline-block',margin:8}}><img src={url} alt={`Original recorded ${side} of ${item.name}`} style={{maxWidth:200,maxHeight:240,objectFit:'contain'}}/><figcaption>Recorded {side}</figcaption></figure>)}</div>}</div>}<p>{item.videoEvidence ? (item.videoEvidence.preparedViews?.length ? 'AI-prepared images isolate the garment from its recorded photos. Covered edges may be reconstructed. Original frames remain available here; these are not measured garment scans.' : 'Original frames from your wardrobe recording, stored on this Mac. Missing angles have not been invented.') : item.sourceScreenshotIndex !== undefined ? 'Reconstructed from a screenshot saved in your Photos library. These images are AI estimates, including unseen sides, and are stored locally. Brand and material details may be incomplete.' : item.source === 'photo' ? 'Original clothing photos uploaded by you, stored in this browser; sent to the image provider only when you choose Generate. No background removal or automatic item identification was performed.' : item.source==='link'?'Product photograph sourced from the linked retailer. Generated angles, where present, are estimates.':'Prepared clothing cutout from the bundled sample catalog.'} Item edits are saved in this browser. Shopping links are search destinations, not verified retailer matches.</p></details>
  </div>;
}
