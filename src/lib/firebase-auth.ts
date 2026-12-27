import { initializeApp, getApps } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';

export type FirebaseConfig = { apiKey: string; authDomain: string; projectId: string; cloudApi: string };
export function readFirebaseConfig(env: Record<string, unknown>): FirebaseConfig | null {
 const apiKey=String(env.VITE_FIREBASE_API_KEY??'').trim();
 const projectId=String(env.VITE_FIREBASE_PROJECT_ID??'').trim();
 const authDomain=String(env.VITE_FIREBASE_AUTH_DOMAIN??'').trim();
 const cloudApi=String(env.VITE_DAYWEAR_CLOUD_API??'').trim();
 if(!apiKey||!/^[a-z][a-z0-9-]{4,62}$/.test(projectId)||!authDomain||!cloudApi)return null;
 try {
  const api=new URL(cloudApi),auth=new URL(`https://${authDomain}`);
  if((api.protocol!=='https:'&&!(env.DEV&&api.protocol==='http:'&&['localhost','127.0.0.1'].includes(api.hostname)))||api.username||api.password||api.search||api.hash||api.pathname!=='/')return null;
  if(auth.host!==authDomain||auth.pathname!=='/'||auth.username||auth.password)return null;
  return {apiKey,projectId,authDomain,cloudApi:api.origin};
 }catch{return null;}
}
let emulatorConnected=false;
export function firebaseAuth(config:FirebaseConfig){
 const app=getApps().find(app=>app.name==='daywear-platform')??initializeApp({apiKey:config.apiKey,authDomain:config.authDomain,projectId:config.projectId},'daywear-platform');
 const auth=getAuth(app);
 const emulator=import.meta.env.DEV?String(import.meta.env.VITE_FIREBASE_AUTH_EMULATOR??''):'';
 if(emulator&&!emulatorConnected){
  const url=new URL(emulator);
  if(url.protocol!=='http:'||!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('The auth emulator must run on localhost.');
  connectAuthEmulator(auth,emulator,{disableWarnings:true});emulatorConnected=true;
 }
 return auth;
}
