// Atelier is the single DayWear product layout.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { BodyMeasurementsForm } from './components/FitProfile';
import { AccountProvider, AccountSettings, useAccount } from './components/account-session';
import { BrowserSignIn } from './components/BrowserSignIn';
import AgentConnection from './components/AgentConnection';
import { OutfitSwapPage } from './components/OutfitSwapPage';
import { OutfitDemoPage } from './components/OutfitDemoPage';
import { useWardrobePageTools } from './lib/use-wardrobe-page-tools';
const WebMCPReview=import.meta.env.DEV?lazy(()=>import('./components/WebMCPReview')):null;
import { isAuthCallback } from './lib/google-auth';
import { useDemo, wardrobeStorageKey } from './lib/useDemo';
import { allGarments as sampleGarments, matchesWardrobeFilter } from './lib/demo-data';
import type { DemoController, Garment, DemoLook } from './lib/demo-types';
import { VariantA } from './prototypes/Atelier';
import { Button, IconButton, Modal, JobProgress, type ModalName } from './prototypes/shared';
import { Icon } from './components/Icon';
import { ReferenceCapture } from './components/ReferenceCapture';
import { ReferenceProvider, useReferenceSession } from './components/reference-session';
import { ProductDetails } from './components/ProductDetails';
import { GarmentUpload } from './components/GarmentUpload';
import { Outfits } from './components/Outfits';
import { ProductLinkImport } from './components/ProductLinkImport';
import { ShareLook } from './components/ShareLook';
import { InspirationImport } from './components/InspirationImport';
import { GapsAndShoppingPanel, ReviewQueuePanel, StyleProfilePanel } from './components/PlatformPanels';
import { platformApi } from './lib/platform-client';
import { createWardrobeArchive, readWardrobeBackup } from './lib/wardrobe-backup';
import { saveLocalValue } from './lib/local-persistence';
import { useCloudWardrobe } from './lib/use-cloud-wardrobe';
function Onboarding({demo,open}:{demo:DemoController;open:(name:ModalName)=>void}){
 const account=useAccount();
 const stages=['welcome','reference','capture','review'];
 const step=stages.indexOf(demo.stage);
 const titles=['Welcome to DayWear','Your reference','Add your pieces','Review your pieces'];
 return <Modal title={titles[step] ?? 'Set up your wardrobe'} className={`onboarding-modal step-${demo.stage}`} onClose={()=>demo.setStage('closet')}>
  <div className="onboarding-progress" aria-label={`Setup step ${step+1} of 4`}>{titles.map((title,i)=><span key={title} className={i<=step?'complete':''} aria-current={i===step?'step':undefined}/>)}</div>
  {demo.stage==='welcome'&&<div className="setup-welcome"><p className="eyebrow">Good things, already in your closet.</p><h2>Make room for<br/><em>your next favorite fit.</em></h2><p>Add your reference, bring in your pieces, and put a look together right here.</p><div className="setup-actions">{account.configured&&<Button primary onClick={()=>open('settings')}>Open my private wardrobe</Button>}<Button primary={!account.configured} onClick={()=>demo.setStage('reference')}>Set up on this device</Button><button className="text-button" onClick={demo.loadSample}>Explore the sample wardrobe</button></div></div>}
  {demo.stage==='reference'&&<ReferenceCapture onContinue={()=>{demo.setReference();demo.clearNotice()}} onSample={()=>{demo.setReference();demo.clearNotice()}}/>}
  {demo.stage==='capture'&&<div className="setup-capture"><p>Add photos of your pieces, or explore how a suitcase video could become a wardrobe.</p><div className="setup-actions"><Button primary icon="upload" onClick={()=>open('capture')}>Add clothing photos</Button></div><div className="setup-sample"><img src="/demo/cream-knit.png" alt="Sample cream sweater"/><div><h3>Try a sample suitcase</h3><p>15 sample pieces. This demo simulates video extraction.</p>{demo.job?.status==='running'?<JobProgress demo={demo}/>:<Button onClick={demo.startCapture}>Try sample import</Button>}</div></div></div>}
  {demo.stage==='review'&&<div className="setup-review"><p>Choose the pieces to add. These are sample front images; back views aren’t available.</p><div className="setup-review-grid">{sampleGarments.map(g=><button key={g.id} aria-label={`Keep ${g.name}`} aria-pressed={demo.reviewedIds.includes(g.id)} onClick={()=>demo.toggleReview(g.id)}><img src={g.image} alt={g.name}/><span>{g.name}</span>{demo.reviewedIds.includes(g.id)&&<Icon name="check" size={13}/>}</button>)}</div><div className="setup-actions"><Button primary disabled={!demo.reviewedIds.length} onClick={demo.confirmCapture}>Add {demo.reviewedIds.length} pieces</Button></div></div>}
  {step>0&&<div className="setup-footer"><button className="text-button" onClick={()=>demo.setStage(step===1?'welcome':step===2?'reference':'capture')}>Back</button><button className="text-button" onClick={()=>demo.setStage('closet')}>Finish later</button></div>}
 </Modal>;
}
function WardrobeBackup({demo,myCloset}:{demo:DemoController;myCloset:boolean}) {
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const download=async()=>{
  setBusy(true);setError('');setMessage('Preparing your wardrobe backup…');
  try{
   const archive=await createWardrobeArchive(demo,undefined,setMessage);
   const url=URL.createObjectURL(archive);
   const link=document.createElement('a');link.href=url;link.download=`daywear-wardrobe-${new Date().toISOString().slice(0,10)}.daywear`;
   link.click();window.setTimeout(()=>URL.revokeObjectURL(url),60000);
   setMessage(`Backup download started: ${demo.garments.length} pieces and ${demo.looks.length} saved fits. Keep the file somewhere safe.`);
  }catch(reason){setError(reason instanceof Error?reason.message:'Could not create the backup.');setMessage('');}
  finally{setBusy(false)}
 };
 const restore=async(file:File)=>{
  setBusy(true);setError('');setMessage('Checking your backup…');let urls:string[]=[];
  try{
   const backup=await readWardrobeBackup(file,undefined,undefined,setMessage);urls=backup.urls;
   if(!window.confirm(`Replace this device’s wardrobe and saved fits with ${backup.value.garments.length} pieces and ${backup.value.looks.length} fits from this backup? Your reference library will stay unchanged.`)){setMessage('Restore canceled. Your wardrobe is unchanged.');return;}
   setMessage('Saving restored pieces, images and fits on this device…');
   const { fitData } = backup.value;
   if (fitData?.profile) backup.value.fitData = {
    ...fitData, profile: { ...fitData.profile, allowAgentSizing: false },
   };
   await saveLocalValue(demo.libraryStorageKey??wardrobeStorageKey(myCloset),backup.value);
   setMessage('Backup restored. Reloading your wardrobe…');window.location.reload();
  }catch(reason){setError(reason instanceof Error?reason.message:'Could not restore the backup.');setMessage('');}
  finally{urls.forEach(url=>URL.revokeObjectURL(url));setBusy(false)}
 };
 return <section className="settings-row"><div><h3>Wardrobe backup</h3><p>Download your pieces, saved fits, body measurements, fit details and wardrobe images in one private .daywear file. Your reference photo/video library is not included. Restore replaces this device’s wardrobe and turns off agent access to body measurements. Older JSON backups are also supported.</p><div className="share-actions"><Button disabled={busy} onClick={()=>void download()}>{busy?'Working…':'Download backup'}</Button><label className="button">Restore backup<input type="file" accept=".daywear,application/octet-stream,application/json,.json" disabled={busy} style={{maxWidth:180}} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void restore(file)}}/></label></div>{message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</div></section>;
}
function WishlistSettings({demo,synced}:{demo:Pick<ReturnType<typeof useDemo>,'garments'|'clearWishlist'>;synced:boolean}) {
 const count=demo.garments.filter(piece=>piece.wardrobeStatus==='wishlist').length;
 const pieces=`${count} ${count===1?'piece':'pieces'}`;
 const clear=()=>{
  if(window.confirm(`Remove all ${pieces} from your wishlist${synced?' across your synced devices':''}?`))demo.clearWishlist();
 };
 return <section className="settings-row"><div><h3>Wishlist</h3><p role="status">{count?`${pieces} on your wishlist.`:'Your wishlist is empty.'}</p><Button disabled={!count} onClick={clear}>Clear wishlist</Button></div></section>;
}
function DemoDialogs({modal,demo,onClose,onInspect,onUseFit,myCloset,sync}:{onUseFit:()=>void;sync:ReturnType<typeof useCloudWardrobe>;myCloset:boolean;modal:ModalName;demo:ReturnType<typeof useDemo>;onClose:()=>void;onInspect:(garment:Garment)=>void}){const account=useAccount();const [sharing,setSharing]=useState<DemoLook|null>(null);const [city,setCity]=useState(demo.city); const references=useReferenceSession(); const [editingReference,setEditingReference]=useState(false); const [serverLooks,setServerLooks]=useState<DemoLook[]>([]);
 useEffect(()=>{
  if(modal!=='looks')return;
  let active=true;
  platformApi.listOutfits().then(res=>{
   if(!active)return;
   setServerLooks(res.outfits.map(o=>({
    id:o.id,name:o.name,note:o.note,favorite:o.favorite,itemIds:o.itemIds,angle:0,createdAt:o.created_at,source:'saved',
    createdBy:o.created_by,status:o.status,rationale:o.rationale,warnings:o.warnings,flatlayUrl:o.flatlay_url,context:o.context,
   })));
  }).catch(()=>{if(active)setServerLooks([]);});
  return()=>{active=false};
 },[modal,account.user?.id]);
 if(modal==='reference'||editingReference)return <Modal title="Your reference" wide onClose={onClose}><ReferenceCapture compact onContinue={()=>{demo.setReference();demo.setStage('closet');demo.clearNotice();onClose()}} onSample={()=>{demo.setReference();demo.setStage('closet');onClose()}}/></Modal>;
 if(modal==='link')return <ProductLinkImport demo={demo} onClose={onClose}/>;
 if(modal==='inspiration')return <InspirationImport demo={demo} onClose={onClose} onReference={()=>setEditingReference(true)}/>;
 if(modal==='review')return <Modal title="Review uncertain fields & proposals" wide onClose={onClose}><ReviewQueuePanel/></Modal>;
 if(modal==='style')return <Modal title="Style & wardrobe profile" wide onClose={onClose}><StyleProfilePanel/></Modal>;
 if(modal==='gaps')return <Modal title="Closet gaps & shopping" wide onClose={onClose}><GapsAndShoppingPanel/></Modal>;
 if(modal==='settings')return <Modal title="Settings" onClose={onClose}><AccountSettings/><CloudSettings sync={sync}/><BodyMeasurementsForm profile={demo.fitData?.profile} onSave={demo.saveBodyMeasurements}/><StyleProfilePanel compact/><div className="settings-row"><div><h3>Your reference</h3><p>{references.assets.length ? `${references.assets.length} references ready for Generate` : 'Add a turn-around video, or use the fictional sample.'}</p></div><Button onClick={()=>setEditingReference(true)}>Manage references</Button></div><div className="settings-row"><div><h3>DayWear in the sidebar</h3><p>The sidebar opens this wardrobe workspace. Sign in to the same DayWear Google account here and on your phone to use your private library.</p><p>Opening DayWear does not share your wardrobe with the chat or generate images.</p></div><a href="https://developers.openai.com/siwc/website" target="_blank" rel="noreferrer">Availability</a></div><label className="form-field">Your city<input value={city} onChange={e=>setCity(e.target.value)}/></label><div className="form-help">Used as a demo label. Weather and occasions are sample data.</div><div className="settings-row"><div><h3>Appearance</h3><p>{demo.theme==='light'?'Warm light':'Quiet dark'} mode</p></div><Button icon={demo.theme==='light'?'moon':'sun'} onClick={demo.toggleTheme}>Switch theme</Button></div><WishlistSettings demo={demo} synced={sync.enabled}/><WardrobeBackup demo={demo} myCloset={myCloset}/><div className="settings-row"><div><h3>A fresh start</h3><p>{sync.enabled?'Delete your account wardrobe, saved fits, and measurements across synced devices, plus references on this device.':'Remove this device’s saved wardrobe, outfits and references.'}</p></div><Button icon="reset" onClick={()=>{if(!window.confirm(sync.enabled?'Delete your account wardrobe, saved fits, and measurements across all synced devices, plus references on this device? This cannot be undone.':'Delete this device’s wardrobe, saved outfits, measurements, generated previews and references? This cannot be undone.'))return;demo.reset();references.reset();onClose()}}>Restart</Button></div><Button primary onClick={()=>{demo.setCity(city.trim()||'New York');onClose()}}>Save preferences</Button><details className="source-details"><summary>Storage & privacy</summary><p>{sync.enabled?'Your signed-in wardrobe and saved fits sync to your private account. This browser keeps a local cache for offline edits. Reference photos and recordings stay on this device.':'This local workspace is saved in this browser. Clearing site data removes its wardrobe, saved fits and references. Sign in for private cloud sync.'} Image generation is optional and requires its own configured provider and explicit action. Product-link import contacts the retailer. Sharing creates a separate preview and is not part of private sync.</p><pre>{JSON.stringify({stage:demo.stage,referenceReady:demo.referenceReady,pieces:demo.garments.length,selected:demo.selectedIds,generated:demo.generated,angle:demo.angle,looks:demo.looks,category:demo.category,query:demo.query,job:demo.job,city:demo.city},null,2)}</pre></details></Modal>;
 if(modal==='looks'){
  const mergedLooks=[...demo.looks,...serverLooks.filter(entry=>!demo.looks.some(local=>local.id===entry.id))];
  return sharing?<ShareLook look={sharing} garments={demo.garments} onClose={()=>setSharing(null)}/>:<Modal title="Outfits" wide onClose={onClose}><Outfits onUpdate={(look,patch)=>demo.updateLook(look.id,patch)} onRemove={look=>demo.removeLook(look.id)} looks={mergedLooks} garments={demo.garments} onLoad={look=>{if(demo.looks.some(local=>local.id===look.id)){demo.loadLook(look.id)}else{demo.selectPieces(look.itemIds,{allowMultiplePerCategory:true})}onUseFit();onClose();}} onShare={setSharing} onInspect={onInspect} onFeedback={(look,verdict)=>{void platformApi.logEvent({event_type:verdict,outfit_id:look.id,item_ids:look.itemIds}).then(res=>{if(res.updated_outfit)setServerLooks(prev=>prev.map(item=>item.id===look.id?{...item,status:res.updated_outfit!.status,favorite:res.updated_outfit!.favorite}:item))}).catch(()=>{})}}/></Modal>;
 }
 if(modal==='chatgpt')return <Modal title="A more personal starting point." onClose={onClose}><span className="status-label">Integration preview</span><p className="modal-intro">Sign in with ChatGPT is a possible way to connect an eligible plan for supported analysis tasks.</p><p>Daywear is not connected yet; access requires OpenAI partner approval. Sign-in does not import your ChatGPT memories or conversations, and plan usage does not cover image generation. This preview makes no connection to your account.</p><label className="consent-row"><input type="checkbox" checked={demo.consent} onChange={e=>demo.setConsent(e.target.checked)}/><span>In a future connection, let me choose the Daywear information I share.</span></label><Button primary onClick={()=>{demo.setStage('reference');onClose()}}>Continue with a sample instead</Button></Modal>;
 if(modal==='capture')return <GarmentUpload demo={demo} onClose={onClose} onSample={()=>{demo.setStage('capture');onClose()}}/>;
 return null;
}
function matchOutfitSwapRoute(pathname: string): { outfitToken?: string; outfitId?: string } | null {
 const tokenMatch=/^\/o\/([^/]+)\/?$/.exec(pathname);
 if(tokenMatch){
  try{return {outfitToken:decodeURIComponent(tokenMatch[1])};}catch{return {outfitToken:tokenMatch[1]};}
 }
 const outfitMatch=/^\/outfit\/([^/]+)\/?$/.exec(pathname);
 if(outfitMatch){
  try{return {outfitId:decodeURIComponent(outfitMatch[1])};}catch{return {outfitId:outfitMatch[1]};}
 }
 return null;
}
export default function App(){
 if(new URLSearchParams(window.location.search).get('browser-sign-in')==='1')return <BrowserSignIn/>;
 const swapRoute=matchOutfitSwapRoute(window.location.pathname);
 return <AccountProvider>{swapRoute?<OutfitSwapPage outfitToken={swapRoute.outfitToken} outfitId={swapRoute.outfitId}/>:/^\/outfit-demo\/?$/.test(window.location.pathname)?<OutfitDemoPage/>:window.location.pathname==='/agent-connect'?<AgentConnectionPage/>:<DaywearApp/>}</AccountProvider>;
}
function AgentConnectionPage(){
 const account=useAccount();
 const [theme]=useState(()=>window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
 if(account.initializing)return <div className="app variant-A" data-theme={theme}><main className="empty-wardrobe" role="status">Opening your DayWear account…</main></div>;
 if(!account.cloudApi||!account.getToken)return <div className="app variant-A" data-theme={theme}><main className="empty-wardrobe"><h1>DayWear private connection</h1><p role="alert">Private agent sign-in is not configured on this deployment. Your wardrobe is unchanged.</p></main></div>;
 return <div className="app variant-A" data-theme={theme}><AgentConnection cloudApiBaseUrl={account.cloudApi} getFirebaseToken={account.getToken} signIn={account.signIn} signedIn={Boolean(account.user)} accountEmail={account.user?.email}/>{account.error&&<p role="alert">{account.error}</p>}</div>;
}
function DaywearApp(){
 const account=useAccount();
 if(account.cloudScope&&account.initializing&&!account.user)return <main className="empty-wardrobe" role="status">Opening your account…</main>;
 const scope=account.cloudScope&&account.user?`${account.cloudScope}:${account.user.id}`:'local';
 return <ReferenceProvider key={scope} storageKey={scope==='local'?'references':`references-cloud:${scope}`}><DaywearWorkspace/></ReferenceProvider>;
}
function DaywearWorkspace(){
 const account=useAccount();
 const connection=useMemo(()=>account.cloudScope&&account.user&&account.cloudApi&&account.getToken?{scope:account.cloudScope,userId:account.user.id,api:account.cloudApi,getToken:account.getToken}:undefined,[account.cloudScope,account.user,account.cloudApi,account.getToken]);
 const myCloset=new URLSearchParams(window.location.search).get('closet')==='my';
 const demo=useDemo(myCloset,connection);
 const sync=useCloudWardrobe(demo,connection);
 const [modal,setModal]=useState<ModalName>(()=>{
  if(isAuthCallback(window.location.href))return 'settings';
  return new URLSearchParams(window.location.search).get('outfit')?'looks':null;
 });
 const [product,setProduct]=useState<Garment|null>(null);
 const [fitRequest,setFitRequest]=useState(0);
 const [wardrobeRequest,setWardrobeRequest]=useState(0);
 const pageToolsStatus=useWardrobePageTools({demo:{...demo,allGarments:demo.garments},ready:demo.libraryReady&&!account.initializing,scope:connection?.scope??'local',cloudEnabled:Boolean(connection),
  showWardrobe:()=>{demo.setStage('closet');setModal(null);setProduct(null);setWardrobeRequest(value=>value+1)},
  showFit:()=>{demo.setStage('closet');setModal(null);setProduct(null);setFitRequest(value=>value+1)},
  showSavedFits:()=>{setProduct(null);setModal('looks')},
  inspect:piece=>{setModal(null);setProduct(piece)},
 });
 useEffect(()=>{if(demo.stage==='welcome'){setModal(current=>current==='settings'?current:null);setProduct(null)}},[demo.stage]);
 useEffect(()=>{document.title=myCloset?'My Closet | DayWear':'DayWear'},[myCloset]);
 if(!demo.libraryReady)return <div className="app variant-A" data-theme={demo.theme}><main className="wardrobe-boot" role="status" aria-live="polite" aria-busy="true"><h1>DayWear</h1><p>Opening your saved wardrobe…</p><div className="wardrobe-boot-grid" aria-hidden="true">{Array.from({length:6},(_,i)=><span key={i} className="wardrobe-boot-card"/>)}</div></main></div>;
 const visibleGarments=demo.garments.filter(g=>matchesWardrobeFilter(g,demo.wardrobeFilter)&&(!demo.selectedCategories.length||demo.selectedCategories.includes(g.category))&&(!demo.categorySubtypes[g.category]||demo.categorySubtypes[g.category]==='All'||g.subtype===demo.categorySubtypes[g.category])&&(!demo.query||`${g.name} ${g.color} ${g.category} ${g.subtype} ${g.material} ${g.brand??''} ${g.size??''}`.toLowerCase().includes(demo.query.toLowerCase())));
 const embedded=new URLSearchParams(window.location.search).get('embed')==='chatgpt';
 const props={myCloset,privateLibrary:Boolean(connection),embedded,fitRequest,wardrobeRequest,catalogStatus:demo.catalogStatus,refreshCatalog:connection?sync.retry:demo.refreshCatalog,demo:{...demo,garments:visibleGarments,allGarments:demo.garments},open:setModal,inspect:setProduct};
 return <div className="app variant-A" data-theme={demo.theme}>
  {connection&&<div className="private-sync-status" data-phase={sync.phase}><span role={sync.phase==='error'||sync.phase==='conflict'?'alert':'status'}>{sync.status}</span><button className="text-button" onClick={()=>setModal('settings')}>{sync.phase==='conflict'?'Resolve changes':'Sync settings'}</button></div>}
  <span hidden data-webmcp-status={pageToolsStatus}/>
  <VariantA {...props}/>
  {WebMCPReview&&new URLSearchParams(window.location.search).get('webmcp-review')==='1'&&<Suspense fallback={null}><WebMCPReview/></Suspense>}
  {demo.stage!=='closet'&&!modal&&<Onboarding demo={demo} open={setModal}/>}
  {demo.notice&&demo.stage==='closet'&&!modal&&!product&&<div className="toast" role="status"><Icon name="check" size={17}/><span>{demo.notice}</span><IconButton label="Dismiss notification" icon="close" onClick={demo.clearNotice}/></div>}
  {modal&&<DemoDialogs onUseFit={()=>setFitRequest(value=>value+1)} sync={sync} myCloset={myCloset} key={modal} modal={modal} demo={demo} onClose={()=>setModal(null)} onInspect={garment=>{setModal(null);setProduct(garment);}}/>}
  {product&&<ProductDetails garment={demo.garments.find(g=>g.id===product.id)??product} demo={demo} onClose={()=>setProduct(null)}/>}
 </div>;
}

function CloudSettings({sync}:{sync:ReturnType<typeof useCloudWardrobe>}){
 if(!sync.enabled)return null;
 return <section className="settings-row"><div><h3>Private sync</h3><p role="status">{sync.status}</p>{sync.localSourceError&&<p role="alert">{sync.localSourceError}</p>}<p>Garment images and saved fits are shared across your signed-in devices. Source recordings and original footage frames stay on this laptop.</p>{sync.phase==='conflict'?<div className="share-actions"><Button onClick={()=>void sync.resolve('local')}>Keep this device’s changes</Button><Button onClick={()=>void sync.resolve('cloud')}>Use cloud changes</Button></div>:<Button disabled={sync.phase==='syncing'||sync.phase==='loading'} onClick={sync.retry}>Sync now</Button>}{sync.localSource&&sync.localSource.garments.length>0&&<div><p>This laptop also has {sync.localSource.garments.length} local pieces and {sync.localSource.looks.length} saved fits.</p><Button disabled={sync.phase==='syncing'||sync.phase==='loading'} onClick={sync.importLocal}>Import this laptop’s wardrobe</Button></div>}</div></section>;
}
