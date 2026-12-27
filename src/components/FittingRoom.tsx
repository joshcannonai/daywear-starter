import { GENERATION_RECIPE_VERSION } from '../lib/generation-types';
import { useId, useState } from 'react';
import type { DemoController, Garment } from '../lib/demo-types';
import { AngleControls, Button, Modal, Person, SelectedPieces, angles, type ModalName } from '../prototypes/shared';
import { Icon } from './Icon';
import LoadingState from './beautiful-ui/loading-state';
import { useReferenceSession } from './reference-session';
import { generationReferenceLimit, orderedReferencePhotos } from '../lib/prepare-generation-images';
import { useGeneration } from '../lib/use-generation';
import { analyzeOutfit, getOutfitSuggestions, getStarterOutfits } from '../lib/outfit-matches';
import { FitComposition } from './FitComposition';
import { replaceFitPiece, targetedSwapOptions } from '../lib/fit-swaps';
import './fit-workspace.css';
import './stylist.css';
import './fit-swaps.css';

export function FittingRoom({demo,open}:{demo:DemoController;open:(name:ModalName)=>void}) {
  const [includeWishlist,setIncludeWishlist]=useState(false);
  const [swapTargetId,setSwapTargetId]=useState<string|null>(null);
  const swapPanelId=useId();
  const [enlarged,setEnlarged]=useState(false);
  const [comparison,setComparison]=useState<Garment[]|null>(null);
  const [compareOpen,setCompareOpen]=useState(false);
  const [saveOpen,setSaveOpen]=useState(false);
  const [lookName,setLookName]=useState('');
  const [requestedScope,setRequestedScope]=useState<'front'|'all'>('front');
  const references=useReferenceSession();
  const garments=demo.allGarments.filter(piece=>demo.selectedIds.includes(piece.id));
  const [lastSuggestion,setLastSuggestion]=useState<{before:string[];after:string[];kind?:'swap'}|null>(null);
  const swapTarget=garments.find(piece=>piece.id===swapTargetId);
  const swapOptions=swapTarget?targetedSwapOptions(garments,demo.allGarments,swapTarget.id,includeWishlist):[];
  const outfitAnalysis=analyzeOutfit(garments);
  const starters=garments.length?[]:getStarterOutfits(demo.allGarments,3);
  const canUndoSuggestion=lastSuggestion&&lastSuggestion.after.length===demo.selectedIds.length&&lastSuggestion.after.every(id=>demo.selectedIds.includes(id));
  const savedCombination=demo.looks.find(look=>look.source==='saved'&&look.itemIds.length===garments.length&&look.itemIds.every(id=>demo.selectedIds.includes(id)));
  const suggestedName=garments.map(piece=>`${piece.color} ${piece.category==='Tops'?'top':piece.category==='Layers'?'layer':piece.category.toLowerCase()}`).join(' + ').slice(0,80);
  const hasPersonalWardrobe=demo.allGarments.some(piece=>piece.source!=='sample');
  const pairings=getOutfitSuggestions(garments,demo.allGarments.filter(piece=>(includeWishlist||piece.wardrobeStatus!=='wishlist')&&(!hasPersonalWardrobe||piece.source!=='sample')),3,includeWishlist);
  const changed=comparison?garments.filter(piece=>!comparison.some(original=>original.id===piece.id)).length+comparison.filter(piece=>!garments.some(current=>current.id===piece.id)).length:0;
  const referenceSignature=JSON.stringify([GENERATION_RECIPE_VERSION,references.primaryId,references.assets.map(asset=>[asset.id,asset.digest,asset.kind])]);
  const savedLook=demo.looks.find(look=>look.referenceSignature===referenceSignature&&look.frames?.length&&look.itemIds.length===garments.length&&look.itemIds.every(id=>garments.some(g=>g.id===id))&&look.pieces?.every(piece=>{const current=garments.find(g=>g.id===piece.id);return current&&['name','color','material','size','brand','image','backImage'].every(key=>current[key as keyof typeof current]===piece[key as keyof typeof piece])}));
  const generation=useGeneration({references:references.assets,primaryId:references.primaryId,garments},(key,ids,angle,blob)=>demo.recordGeneratedFrame(key,ids,angle,blob,referenceSignature),savedLook?.frames?{key:savedLook.generationKey??savedLook.id,frames:savedLook.frames}:undefined);
  const photos=orderedReferencePhotos({references:references.assets,primaryId:references.primaryId},generationReferenceLimit(garments));
  const video=references.assets.find(asset=>asset.kind==='video');
  const primaryPhoto=photos[0];
  const hasPersonalReference=Boolean(primaryPhoto||video);
  const frame=generation.frames[demo.angle];
  const ready=generation.frames.filter(Boolean).length;
  const running=generation.phase==='preparing'||generation.phase==='generating';
  const showResult=running||ready>0||generation.phase==='failed'||generation.phase==='canceled';
  const allReady=ready===8&&generation.phase==='complete';
  const referenceSummary=photos.length
    ? `${photos.length} reference ${photos.length===1?'photo':'photos'} · primary first${video?' · video not used':''}`
    : video?`Up to ${generationReferenceLimit(garments)} silent video frames`:'Fictional sample reference';
  const phaseLabel=generation.phase==='preparing'?'Preparing references and pieces':`Generating ${angles[generation.activeAngle??0].toLowerCase()} view`;
  const explanation=frame
    ? 'Generated preview · fit and details may vary.'
    : running?'Views appear as they finish. Empty angles have not been generated yet.'
    : ready?'This angle has not been generated. Continue to finish the remaining views.'
    : hasPersonalReference?'Your reference; the selected outfit has not been rendered yet.':'Sample person · generate to see your selected pieces.';
  const renderModel=()=>{
    if(frame)return <img className="fitting-generation-image" src={frame.url} alt={`Generated outfit, ${angles[demo.angle].toLowerCase()} view`}/>;
    if(running||ready||generation.phase==='failed'||generation.phase==='canceled')return <div className="fitting-generation-placeholder"><Icon name="camera" size={29}/><strong>{angles[demo.angle]} view</strong><span>{running?(generation.activeAngle===demo.angle?'Generating this angle…':'Waiting for this angle'):'Not generated yet'}</span></div>;
    if(primaryPhoto&&demo.angle===0)return <img className="fitting-generation-image reference-photo" src={primaryPhoto.url} alt="Your primary reference; selected outfit not rendered"/>;
    if(hasPersonalReference)return <div className="fitting-generation-placeholder"><Icon name="camera" size={29}/><strong>{video&&!photos.length?'Video reference ready':`${angles[demo.angle]} view`}</strong><span>Generate an outfit to see this angle.</span></div>;
    return <Person angle={demo.angle}/>;
  };
  const start=()=>{const scope=ready>0?'all':'front';setRequestedScope(scope);demo.setAngle(0);void generation.generate(scope)};
  const targetViews=requestedScope==='front'?1:8;
  const pendingViews=ready>0?8-ready:1;
  const extension=frame?.mimeType==='image/jpeg'?'jpg':frame?.mimeType==='image/webp'?'webp':'png';

  return <aside className="preview-panel fitting-room fitting-generation" aria-label="Fitting room">
    <div className="section-line">{/* biome-ignore lint/correctness/useUniqueElementIds: The single fitting room exposes a stable workspace navigation focus target. */}<h2 className="fit-title" id="your-fit-heading" tabIndex={-1}>Your Fit</h2><span className="tiny-label">{showResult?(frame?'Generated':'In progress'):`${garments.length} ${garments.length===1?'piece':'pieces'}`}</span></div>
    {showResult ? <>
      <button className="fitting-model-button" onClick={()=>setEnlarged(true)} aria-label="Enlarge fitting room preview">{renderModel()}<span>Click to enlarge</span></button>
      <AngleControls demo={demo}/>
      <p className="fitting-explanation">{explanation}</p>
      {frame&&<a className="fitting-generation-download" href={frame.url} download={`daywear-${angles[demo.angle].toLowerCase().replaceAll(' ','-')}.${extension}`}>Download current view</a>}
      <div className="selection-heading"><h3>In this fit</h3><span>{demo.selectedIds.length} selected</span></div>
      <SelectedPieces demo={demo}/>
    </> : <FitComposition garments={garments} demo={demo}/>}
    {garments.length>0&&<section className="fit-swaps" aria-label="Change one piece">
      <div className="fit-swaps-heading"><h3>Change one piece</h3><span>Keep the rest</span></div>
      <div className="fit-swap-targets">{garments.map(piece=><button key={piece.id} type="button" disabled={running} aria-label={`Swap ${piece.name}`} aria-expanded={swapTarget?.id===piece.id} aria-controls={swapPanelId} className={swapTarget?.id===piece.id?'is-active':''} onClick={()=>setSwapTargetId(current=>current===piece.id?null:piece.id)}><img src={piece.thumbnailImage??piece.image} alt="" width={26} height={38}/><span><strong>{piece.name}</strong><small>Swap {piece.category==='Tops'?'top':piece.category==='Bottoms'?'bottoms':piece.category==='Layers'?'layer':piece.category==='Shoes'?'shoes':'accessory'}</small></span><Icon name="reset" size={14}/></button>)}</div>
      {swapTarget&&<div id={swapPanelId} className="fit-swap-options" role="group" aria-label={`Alternatives to ${swapTarget.name}`}>
        <div className="fit-swaps-heading"><h4>Replace {swapTarget.name}</h4><button type="button" className="fit-text-action" onClick={()=>setSwapTargetId(null)}>Done</button></div>
        <p>Only this piece changes. Your other pieces stay selected.</p>
        <label className="fit-swap-wishlist"><input type="checkbox" checked={includeWishlist} onChange={event=>setIncludeWishlist(event.target.checked)}/>Include wishlist alternatives</label>
        {swapOptions.length?swapOptions.map(({piece,reason})=><div className="fit-swap-option" key={piece.id}><button type="button" disabled={running} aria-label={`Swap ${swapTarget.name} for ${piece.name}`} onClick={()=>{
          const before=[...demo.selectedIds];
          const after=replaceFitPiece(before,demo.allGarments,swapTarget.id,piece.id,includeWishlist);
          if(before.every((id,index)=>after[index]===id))return;
          if(!comparison)setComparison(garments.map(current=>({...current})));
          setLastSuggestion({before,after,kind:'swap'});
          demo.selectPieces(after,{allowMultiplePerCategory:true});setSwapTargetId(null);
        }}><img src={piece.thumbnailImage??piece.image} alt="" width={40} height={50}/><span><strong>{piece.name}</strong><small>{piece.wardrobeStatus==='wishlist'?'Wishlist':'Owned'} · {piece.color}</small></span><span className="fit-swap-use">Use</span></button><details><summary>Why this option?</summary><p>{reason}</p></details></div>):<p className="fit-swap-empty">No other {includeWishlist?'owned or wishlist':'owned'} pieces in this category. {includeWishlist?'Add another piece to your wardrobe to compare.':'Include wishlist alternatives to see more options.'}</p>}
      </div>}
    </section>}
    <div className="fitting-actions"><Button primary disabled={!garments.length||running||Boolean(savedCombination)} onClick={()=>{setLookName(suggestedName);setSaveOpen(true)}}>{savedCombination?'Fit saved':'Save fit'}</Button><>{generation.configuration?.configured&&<Button disabled={!garments.length||garments.length>5||running||allReady} onClick={()=>hasPersonalReference?start():open('reference')}>{running?'Generating…':allReady?'Outfit ready':ready?`Generate ${8-ready} more views`:'Preview on me'}</Button>}</>{ready>0&&<Button icon="save" onClick={()=>open('looks')}>View outfits</Button>}</div>
    {savedCombination?<p className="fit-save-note" role="status">Saved as “{savedCombination.name}”. <button className="fit-text-action" onClick={()=>open('looks')}>Open saved fits</button></p>:garments.length>0&&<p className="fit-save-note">Save your pieces now. Generating a preview is optional.</p>}
    <div className="fit-compare-actions">
      {canUndoSuggestion&&<button className="fit-text-action" disabled={running} onClick={()=>{demo.selectPieces(lastSuggestion.before,{allowMultiplePerCategory:true});setLastSuggestion(null);setSwapTargetId(null)}}>{lastSuggestion.kind==='swap'?'Undo last swap':'Undo last suggestion'}</button>}
      {comparison?<><Button disabled={!changed} onClick={()=>setCompareOpen(true)}>Compare versions</Button><button className="fit-text-action" onClick={()=>setComparison(null)}>Cancel</button><p role="status">{changed?'Your original is kept. Compare when you’re ready.':'Swap a piece to try another version. Your original is kept.'}</p></>:<button className="fit-text-action" disabled={!garments.length||running} onClick={()=>setComparison(garments.map(piece=>({...piece})))}>Compare another version</button>}
    </div>
    {!garments.length&&<p className="fit-daily-guide">Choose a piece with the + button. Then try a pairing and save your combination.</p>}
    {!garments.length&&starters.length>0&&<section className="stylist-starts" aria-label="Outfit starting points"><h3>A place to start</h3><p>From your owned pieces, using saved colors and item types. Choose a combination to review.</p>{starters.map(outfit=><article key={outfit.pieces[0].id}><div className="stylist-start-images">{outfit.pieces.map(piece=><img key={piece.id} src={piece.image} alt={piece.name}/>)}</div><h4>{outfit.name}</h4><details><summary>Why these pieces?</summary><ul>{outfit.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></details><Button onClick={()=>demo.selectPieces(outfit.pieces.map(piece=>piece.id))}>Try this fit</Button></article>)}</section>}
    {garments.length>0&&<section className="fit-pairings" aria-label="Pairing suggestions">
      <div className="fit-outfit-analysis"><h3>Your fit, together</h3><p className="fit-analysis-basis">Based on saved colors, fabrics and item types across your selected pieces. Not a fit or drape prediction.</p>
        {outfitAnalysis.strengths.length>0&&<><h4>What connects it</h4><ul>{outfitAnalysis.strengths.map(reason=><li key={reason}>{reason}</li>)}</ul></>}
        {outfitAnalysis.considerations.length>0&&<><h4>Worth considering</h4><ul>{outfitAnalysis.considerations.map(reason=><li key={reason}>{reason}</li>)}</ul></>}
      </div>
      <h3>Try with this fit</h3><label className="fine-print"><input type="checkbox" checked={includeWishlist} onChange={e=>setIncludeWishlist(e.target.checked)}/> Include wishlist pieces</label><p>{includeWishlist?'From owned and wishlist pieces':hasPersonalWardrobe?'From your owned pieces':'From the sample wardrobe'}. Each option is checked against the pieces you would keep.</p>
      <div>{pairings.length?pairings.map(({piece,replaced,reason,improvement})=><div key={piece.id} className="fit-suggestion-option"><button className="fit-pairing" disabled={running} onClick={()=>{setLastSuggestion({before:[...demo.selectedIds],after:[...demo.selectedIds.filter(id=>id!==replaced?.id),piece.id]});demo.toggleGarment(piece.id)}} aria-label={replaced?`Replace ${replaced.name} with ${piece.name}`:`Add ${piece.name} to your fit`}><img src={piece.image} alt=""/><span><strong>{piece.name}</strong><em>{replaced?`${improvement?'Suggested swap':'Alternative'}: replace ${replaced.name}`:'Add to fit'}</em></span><Icon name={replaced?'reset':'plus'} size={15}/></button><details><summary>Why this option?</summary><p>{reason}</p></details></div>):<p>No other pieces to compare. Include your wishlist or add more owned pieces.</p>}</div>
    </section>}

    {comparison&&compareOpen&&<Modal title="Which fit do you prefer?" wide onClose={()=>setCompareOpen(false)}><p className="tiny-label">Highlighted pieces differ between versions. Comparing is free.</p><div className="fit-comparison-grid">{[{label:'Original',pieces:comparison},{label:'New version',pieces:garments}].map((option,index)=><section key={option.label}><h3>{option.label}</h3><div className="fit-comparison-pieces">{option.pieces.map(piece=>{const different=!(index===0?garments:comparison).some(other=>other.id===piece.id);return <figure key={piece.id} className={different?'is-different':''}><img src={piece.image} alt={piece.name}/><figcaption>{piece.name}{different&&<small>Changed piece</small>}</figcaption></figure>})}</div><Button primary disabled={!option.pieces.length||running} onClick={()=>{demo.selectPieces(option.pieces.map(piece=>piece.id),{allowMultiplePerCategory:true});setCompareOpen(false);setComparison(null)}}>Use {index===0?'original':'new version'}</Button><Button disabled={!option.pieces.length} onClick={()=>demo.saveLook(undefined,option.pieces.map(piece=>piece.id))}>Save this fit</Button></section>)}</div></Modal>}
    {saveOpen&&<Modal title="Save your fit" onClose={()=>setSaveOpen(false)}><form onSubmit={event=>{event.preventDefault();if(!lookName.trim())return;demo.saveLook(lookName.trim());setSaveOpen(false);setLookName('');open('looks')}}><p className="fit-save-note">Save these pieces together. No image generation or reference video needed.</p><div className="fit-save-pieces">{garments.map(piece=><img key={piece.id} src={piece.image} alt={piece.name}/>)}</div><label>Fit name<input autoFocus required value={lookName} onChange={event=>setLookName(event.target.value)} maxLength={80} placeholder="Cream knit + dark denim"/></label><button className="button primary" type="submit">Save fit</button></form></Modal>}
    {running&&<div className="fitting-generation-progress"><LoadingState label={phaseLabel}/><div className="progress-line" role="progressbar" aria-label="Outfit views completed" aria-valuemin={0} aria-valuemax={targetViews} aria-valuenow={ready}><span style={{width:`${Math.min(1,ready/targetViews)*100}%`}}/></div><div className="fitting-generation-progress-note"><span>{Math.min(ready,targetViews)} of {targetViews} {targetViews===1?'view':'views'} ready</span><button onClick={generation.cancel}>Stop generation</button></div></div>}
    {generation.error&&<p className="fitting-generation-error" role="alert">{generation.error}</p>}
    {generation.phase==='canceled'&&!generation.error&&<p className="fitting-generation-status" role="status">Stopped. Completed views are kept; continue when you’re ready.</p>}
    {allReady&&<p className="fitting-generation-status" role="status">All 8 views saved to Outfits.</p>}
    {frame&&savedLook&&<div className="fit-feedback"><label>How close is this preview?<select aria-label="Preview accuracy" value={savedLook.feedback??''} onChange={event=>demo.updateLook(savedLook.id,{feedback:event.target.value as 'accurate'|'identity'|'garment'|'proportions'})}><option value="" disabled>Give feedback</option><option value="accurate">Looks accurate</option><option value="identity">Face is different</option><option value="garment">Clothing details are off</option><option value="proportions">Body proportions are off</option></select></label></div>}
    <details className="fit-generation-options"><summary>Optional image previews</summary><p>Build, compare and save fits without AI. Image previews need a separate provider connection and your explicit action.</p>
    {!generation.configuration?.configured&&<div className="fitting-generation-setup"><p>{generation.configurationLoading?'Checking generation connection…':generation.configurationError||generation.configuration?.disabledReason||'The image API is not configured yet.'}</p><Button icon="reset" disabled={generation.configurationLoading} onClick={()=>{void generation.refreshConfiguration()}}>Check connection</Button></div>}
    <button className="fit-text-action fit-reference-link" onClick={()=>open('reference')}>{hasPersonalReference?'Change my reference':'Add my reference video'}</button>

    <details className="fit-generation-details"><summary>Generation details</summary><p>{referenceSummary}. Generate sends selected references and pieces to Seedream via Replicate. Saved outfit previews follow your wardrobe storage mode and can also be downloaded.</p></details>
    {generation.configuration?.configured&&!allReady&&<p className="fitting-generation-cost">{pendingViews} {pendingViews===1?'view':'views'} · estimated ${(pendingViews*.03).toFixed(2)}</p>}
    </details>
    {enlarged&&<Modal title={frame?'Your generated outfit':hasPersonalReference?'Your reference':'Sample reference'} onClose={()=>setEnlarged(false)} wide className="fit-preview-modal"><div className="enlarged-fitting-model fitting-generation-enlarged">{renderModel()}</div><AngleControls demo={demo}/><p className="fitting-explanation">{explanation}</p>{frame&&<a className="fitting-generation-download" href={frame.url} download={`daywear-${angles[demo.angle].toLowerCase().replaceAll(' ','-')}.${extension}`}>Download current view</a>}</Modal>}
  </aside>;
}
