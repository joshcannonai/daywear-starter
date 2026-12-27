import { useRef, useState } from 'react';
import { Button } from '../prototypes/shared';
import { Icon } from './Icon';
import { useReferenceSession } from './reference-session';
import './ReferenceCapture.css';

export function ReferenceCapture({ onContinue, onSample, compact = false }: { onContinue: () => void; onSample: () => void; compact?: boolean }) {
  const references = useReferenceSession();
  const input = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const videos = references.assets.filter(asset => asset.kind === 'video');
  const add = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true); setMessage('');
    try { setMessage(await references.addFiles(files, 'video')); }
    finally { setBusy(false); }
  };
  return <section className={`reference-capture ${compact ? 'is-compact' : ''}`} aria-label="Your reference video">
    <input ref={input} hidden type="file" accept="video/mp4,video/webm,video/quicktime" aria-label="Choose reference video" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void add(files); }}/>
    <button type="button" className={`reference-dropzone ${dragging ? 'is-dragging' : ''}`} aria-label="Upload reference video" aria-busy={busy} onClick={() => { if (!busy) input.current?.click(); }}
      onDragEnter={event => { event.preventDefault(); dragDepth.current++; setDragging(true); }}
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={event => { event.preventDefault(); if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
      onDrop={event => { event.preventDefault(); dragDepth.current = 0; setDragging(false); void add(Array.from(event.dataTransfer.files)); }}>
      <Icon name="upload" size={28}/><strong>{busy ? 'Checking video…' : 'Drop your turn-around video here'}</strong><span>{busy ? 'One moment' : 'or click to browse'}</span><small>One MP4, MOV or WebM · up to 200 MB</small>
    </button>
    <p className="reference-video-guide">Start facing the camera, then turn slowly once in place. Keep your whole body in frame, arms slightly away from your sides, with steady lighting and a fixed camera around waist height.</p>
    {videos.map(video=><div className="reference-video-ready" key={video.id}><Icon name="camera" size={20}/><div><strong>{video.name}</strong><span>Video ready · frames are extracted silently when you generate</span></div><button className="icon-button" aria-label={`Remove ${video.name}`} onClick={()=>references.remove(video.id)}><Icon name="close" size={16}/></button></div>)}
    {message && <p className="reference-message" role="status">{message}</p>}
    <div className="reference-continue"><Button primary disabled={!videos.length || busy} onClick={onContinue}>{compact ? 'Done' : 'Continue'}</Button>{!compact && <button className="text-button" onClick={() => { references.reset(); onSample(); }}>Use sample</button>}</div>
  </section>;
}
