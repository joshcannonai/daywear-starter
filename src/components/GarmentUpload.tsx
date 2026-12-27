import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { DemoController, Garment } from '../lib/demo-types';
import { Button, Modal } from '../prototypes/shared';
import { Icon } from './Icon';
import { inspectGarmentPhoto, type GarmentPhoto } from './garment-photo';
import { normalizeProductSource } from '../lib/product-source';
import './GarmentUpload.css';

type PhotoSide='front'|'back';
const styles:Record<Garment['category'],string[]>={Tops:['Short sleeve','Long sleeve','Collared','Other'],Layers:['Hoodies','Knitwear','Jackets','Other'],Bottoms:['Trousers','Jeans','Joggers','Shorts','Cargo','Other'],Accessories:['Sunglasses','Other'],Shoes:['Sneakers','Boots','Loafers','Other']};
export function GarmentUpload({demo,onClose,onSample,initialStatus='owned',initialSourceUrl=''}:{demo:DemoController;onClose:()=>void;onSample?:()=>void;initialStatus?:'owned'|'wishlist';initialSourceUrl?:string}) {
  const formId=useId();
  const [photos,setPhotos]=useState<Partial<Record<PhotoSide,GarmentPhoto>>>({});
  const photoRef=useRef<Partial<Record<PhotoSide,GarmentPhoto>>>({});
  const [pending,setPending]=useState({front:false,back:false});
  const [errors,setErrors]=useState({front:'',back:'',form:''});
  const [name,setName]=useState('');
  const [category,setCategory]=useState<Garment['category']>('Tops');
  const [subtype,setSubtype]=useState('Short sleeve');
  const [color,setColor]=useState('');
  const [material,setMaterial]=useState('');
  const [size,setSize]=useState('');
  const [brand,setBrand]=useState('');
  const [status,setStatus]=useState<'owned'|'wishlist'>(initialStatus);
  const [sourceUrl,setSourceUrl]=useState(initialSourceUrl);
  const live=useRef(true);
  const requests=useRef({front:0,back:0});
  const controllers=useRef<Partial<Record<PhotoSide,AbortController>>>({});
  const owned=useRef(new Set<string>());
  const release=(url:string)=>{if(owned.current.delete(url))URL.revokeObjectURL(url)};
  useEffect(()=>{live.current=true;return()=>{live.current=false;requests.current.front++;requests.current.back++;controllers.current.front?.abort();controllers.current.back?.abort();owned.current.forEach(url=>URL.revokeObjectURL(url));owned.current.clear()}},[]);
  const choose=async(side:PhotoSide,file:File)=>{
    controllers.current[side]?.abort();const abort=new AbortController();controllers.current[side]=abort;const request=++requests.current[side];
    setPending(previous=>({...previous,[side]:true}));setErrors(previous=>({...previous,[side]:'',form:''}));
    try {
      const photo=await inspectGarmentPhoto(file,abort.signal);
      if(!live.current||requests.current[side]!==request){URL.revokeObjectURL(photo.url);return}
      owned.current.add(photo.url);const previous=photoRef.current[side];if(previous)release(previous.url);
      photoRef.current={...photoRef.current,[side]:photo};setPhotos(photoRef.current);
    } catch(error) {if(live.current&&requests.current[side]===request&&!abort.signal.aborted)setErrors(previous=>({...previous,[side]:error instanceof Error?error.message:'This photo could not be opened.'}))}
    finally {if(live.current&&requests.current[side]===request)setPending(previous=>({...previous,[side]:false}))}
  };
  const cancelPhotoLoad=(side:PhotoSide)=>{requests.current[side]++;controllers.current[side]?.abort();setPending(previous=>({...previous,[side]:false}));setErrors(previous=>({...previous,[side]:''}))};
  const remove=(side:PhotoSide)=>{
    cancelPhotoLoad(side);const photo=photoRef.current[side];if(photo)release(photo.url);
    photoRef.current={...photoRef.current,[side]:undefined};setPhotos(photoRef.current);setPending(previous=>({...previous,[side]:false}));setErrors(previous=>({...previous,[side]:''}));
  };
  const submit=(event:FormEvent)=>{
    event.preventDefault();if(pending.front||pending.back)return;
    const front=photoRef.current.front;if(!front){setErrors(previous=>({...previous,form:'Add a front photo first.'}));return}
    const productSource=normalizeProductSource(sourceUrl);
    if(sourceUrl.trim()&&!productSource){setErrors(previous=>({...previous,form:'Use a full HTTPS product link, or leave the link empty.'}));return;}
    const accepted=demo.addPhotoGarment({name:name.trim()||'My new piece',category,subtype,color:color.trim()||'Not specified',material:material.trim()||'Not specified',size:size.trim()||undefined,brand:brand.trim()||undefined,image:front.url,backImage:photoRef.current.back?.url,wardrobeStatus:status,sourceUrl:productSource});
    if(!accepted){setErrors(previous=>({...previous,form:'This piece could not be added. Check its category and photos.'}));return}
    // Ownership transfers to the wardrobe store, which releases imported URLs on reset/unmount.
    owned.current.delete(front.url);if(photoRef.current.back)owned.current.delete(photoRef.current.back.url);
    onClose();
  };
  const photoField=(side:PhotoSide)=>{
    const photo=photos[side];const label=side==='front'?'Front photo':'Back photo';
    return <div className="garment-upload-photo"><div className="garment-upload-photo-heading"><span>{label}</span><small>{side==='front'?'Required':'Optional'}</small></div><label className={`garment-upload-target ${photo?'has-photo':''}`} htmlFor={`${formId}-${side}`}>
      {photo?<img src={photo.url} alt={`${side==='front'?'Front':'Back'} clothing photo preview`}/>:<><Icon name="camera" size={25}/><span>{pending[side]?'Opening photo…':`Choose ${side} photo`}</span></>}
      <input id={`${formId}-${side}`} type="file" accept="image/jpeg,image/png,image/webp,image/avif" aria-label={`Choose ${side} clothing photo`} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void choose(side,file)}}/>
      {photo&&<span className="garment-upload-replace">{pending[side]?'Opening replacement…':'Replace photo'}</span>}
    </label>{(photo||pending[side])&&<button className="garment-upload-remove" type="button" onClick={()=>pending[side]?cancelPhotoLoad(side):remove(side)}>{pending[side]?'Cancel upload':`Remove ${side}`}</button>}{errors[side]&&<p className="garment-upload-error" role="alert">{errors[side]}</p>}</div>;
  };
  return <Modal title="Add a piece to DayWear" onClose={onClose} wide><form className="garment-upload" onSubmit={submit}>
    <p className="garment-upload-intro">Add a photo or retailer screenshot of one item, then review its details. Crop screenshots to the clothing first. Daywear keeps the supplied image; hidden details are not recovered.</p>
    <div className="owned-choice" role="group" aria-label="Save this piece to"><button type="button" aria-pressed={status==='owned'} onClick={()=>setStatus('owned')}>My Closet</button><button type="button" aria-pressed={status==='wishlist'} onClick={()=>setStatus('wishlist')}>Wishlist</button></div>
    <div className="garment-upload-photos">{photoField('front')}{photoField('back')}</div>
    <p className="garment-upload-formats">JPG, PNG, WebP or AVIF · up to 20 MB per photo</p>
    <div className="garment-upload-fields"><label className="garment-upload-name">Name<input value={name} onChange={event=>setName(event.target.value)} maxLength={120} placeholder="My new piece"/></label><label>Category<select required value={category} onChange={event=>{const next=event.target.value as Garment['category'];setCategory(next);setSubtype(styles[next][0])}}>{Object.keys(styles).map(value=><option key={value}>{value}</option>)}</select></label><label>Style<select value={subtype} onChange={event=>setSubtype(event.target.value)}>{styles[category].map(value=><option key={value}>{value}</option>)}</select></label><label>Color<input value={color} onChange={event=>setColor(event.target.value)} maxLength={80} placeholder="e.g. Navy"/></label><label>Size<input value={size} onChange={event=>setSize(event.target.value)} maxLength={40} placeholder="e.g. XL or 36 × 34"/></label><label>Material<input value={material} onChange={event=>setMaterial(event.target.value)} maxLength={120} placeholder="e.g. Cotton"/></label><label>Brand <span>(optional)</span><input value={brand} onChange={event=>setBrand(event.target.value)} maxLength={80} placeholder="e.g. Uniqlo"/></label></div>
    <label className="form-field">Product link (optional)<input type="url" value={sourceUrl} onChange={event=>setSourceUrl(event.target.value)} maxLength={2048} placeholder="https://www.amazon.com/dp/…"/></label>
    <p className="fine-print">The link stays with the piece. This photo flow does not fetch or verify the listing.</p>
    {errors.form&&<p className="garment-upload-error" role="alert">{errors.form}</p>}
    <div className="garment-upload-submit"><p>Photos stay on this device until you explicitly generate a preview. Download a wardrobe backup to keep a separate copy.</p><button className="button primary" type="submit" disabled={!photos.front||pending.front||pending.back}><Icon name="plus" size={16}/>Add to {status==='wishlist'?'wishlist':'My Closet'}</button></div>
    {onSample&&<div className="garment-upload-sample"><div><strong>Explore the suitcase demo</strong><p>Try the prepared sample flow. It does not extract clothing from a real video.</p></div><Button onClick={onSample}>Use sample video</Button></div>}
  </form></Modal>;
}
