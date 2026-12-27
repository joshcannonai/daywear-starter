import { loadLocalValue, saveLocalValue } from '../lib/local-persistence';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export type ReferenceKind = 'photo' | 'video';
export type ReferenceAsset = { id: string; url: string; name: string; kind: ReferenceKind; bytes: number; digest: string };
type ReferenceSession = {
  assets: ReferenceAsset[];
  primaryId: string | null;
  addFiles: (files: File[], kind: ReferenceKind) => Promise<string>;
  remove: (id: string) => void;
  selectPrimary: (id: string) => void;
  reset: () => void;
};
const Context = createContext<ReferenceSession | null>(null);

async function inspectMedia(file: File, kind: ReferenceKind) {
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(value => value.toString(16).padStart(2, '0')).join('');
  await new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const media = kind === 'photo' ? new Image() : document.createElement('video');
    const finish = (valid: boolean) => { clearTimeout(timeout); media.onload = null; media.onerror = null; if (media instanceof HTMLVideoElement) { media.onloadedmetadata = null; media.removeAttribute('src'); media.load(); } URL.revokeObjectURL(url); valid ? resolve() : reject(new Error('unreadable')); };
    const timeout = window.setTimeout(() => finish(false), 12000);
    media.onerror = () => finish(false);
    if (media instanceof HTMLVideoElement) { media.preload = 'metadata'; media.muted = true; media.onloadedmetadata = () => finish(media.videoWidth > 0 && media.videoHeight > 0); }
    else media.onload = () => finish(media.naturalWidth > 0 && media.naturalHeight > 0);
    media.src = url;
  });
  return digest;
}

export function ReferenceProvider({ children, storageKey='references' }: { children: ReactNode; storageKey?:string }) {
  const [assets, setAssets] = useState<ReferenceAsset[]>([]);
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const current = useRef<ReferenceAsset[]>([]);
  const urls = useRef(new Set<string>());
  const epoch = useRef(0);
  const [hydrated, setHydrated] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const release = useCallback((url: string) => { URL.revokeObjectURL(url); urls.current.delete(url); }, []);
  const reset = useCallback(() => {
    epoch.current++;
    void saveLocalValue(storageKey, { assets: [], primaryId: null }).catch(() => setStorageError(true));
    urls.current.forEach(url => URL.revokeObjectURL(url));
    urls.current.clear(); current.current = []; setAssets([]); setPrimaryId(null);
  }, [storageKey]);
  useEffect(() => {
    let active = true;
    const request = epoch.current;
    loadLocalValue<{ assets: ReferenceAsset[]; primaryId: string | null }>(storageKey).then(saved => {
      if (!saved) return;
      if (!active || request !== epoch.current || current.current.length) { saved.urls.forEach(URL.revokeObjectURL); return; }
      saved.urls.forEach(url => urls.current.add(url));
      current.current = saved.value.assets; setAssets(saved.value.assets); setPrimaryId(saved.value.primaryId);
    }).catch(() => setStorageError(true)).finally(() => { if (active) setHydrated(true); });
    return () => { active = false; epoch.current++; urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear(); };
  }, [storageKey]);
  useEffect(() => {
    if (hydrated) void saveLocalValue(storageKey, { assets, primaryId }).catch(() => setStorageError(true));
  }, [assets, primaryId, hydrated, storageKey]);
  const addFiles = useCallback(async (files: File[], kind: ReferenceKind) => {
    const request = ++epoch.current;
    const messages: string[] = [];
    let added = 0;
    for (const file of files) {
      if (request !== epoch.current) return 'Reference import was canceled.';
      const valid = kind === 'photo'
        ? ['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)
        : ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);
      if (!valid) { messages.push(`${file.name}: use ${kind === 'photo' ? 'JPG, PNG, WebP or AVIF' : 'MP4, WebM or MOV'}.`); continue; }
      const limit = kind === 'photo' ? 20 : 200;
      if (file.size > limit * 1024 * 1024) { messages.push(`${file.name}: keep each ${kind} under ${limit} MB.`); continue; }
      if (file.size === 0) { messages.push(`${file.name} is empty.`); continue; }
      let digest: string;
      try { digest = await inspectMedia(file, kind); } catch { messages.push(`${file.name}: this browser cannot read the file. Try a different photo or an MP4/WebM video.`); continue; }
      if (request !== epoch.current) return 'Reference import was canceled.';
      let next = [...current.current];
      if (next.some(a => a.digest === digest && a.kind === kind)) continue;
      if (kind === 'photo' && next.filter(a => a.kind === 'photo').length >= 10) { messages.push('Keep up to 10 reference photos. Remove one to add another.'); break; }
      if (kind === 'video') { next.forEach(a => release(a.url)); next = []; }
      const url = URL.createObjectURL(file); urls.current.add(url);
      next.push({ id: crypto.randomUUID(), url, name: file.name, kind, bytes: file.size, digest }); added++;
      current.current = next; setAssets(next);
      setPrimaryId(id => next.some(a => a.id === id) ? id : (next.find(a => a.kind === 'photo')?.id ?? null));
      if (kind === 'video') break;
    }
    if (storageError) messages.push('Device storage is unavailable. Keep this page open; these references may not survive a reload.');
    return messages.join(' ') || (added ? `${added} ${kind === 'photo' ? 'photo' + (added > 1 ? 's' : '') : 'video'} saved on this device.` : 'These files are already in your references.');
  }, [release, storageError]);
  const remove = useCallback((id: string) => {
    const asset = current.current.find(a => a.id === id); if (asset) release(asset.url);
    const next = current.current.filter(a => a.id !== id); current.current = next; setAssets(next);
    setPrimaryId(previous => previous === id ? (next.find(a => a.kind === 'photo')?.id ?? null) : previous);
  }, [release]);
  return <Context.Provider value={{ assets, primaryId, addFiles, remove, selectPrimary: setPrimaryId, reset }}>{children}</Context.Provider>;
}

export function useReferenceSession() {
  const value = useContext(Context);
  if (!value) throw new Error('ReferenceProvider is required');
  return value;
}
