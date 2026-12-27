import { createContext, useContext, useEffect, useRef, useState, useId, type ReactNode } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { firebaseAuth, readFirebaseConfig } from '../lib/firebase-auth';
import { setPlatformAuthTokenProvider } from '../lib/platform-client';
import { BROWSER_SIGNIN_ORIGIN, claimBrowserSignIn, createBrowserSignIn, isEmbeddedSignIn, openSignInBrowser } from '../lib/browser-signin';
import { getGoogleAuthClient, googleRedirectUrl, initializeGoogleAuth, readAuthConfig } from '../lib/google-auth';
import './account.css';

type Account = { configured: boolean; user: {id:string;email?:string} | null; initializing?:boolean; cloudScope?:string; cloudApi?:string; getToken?:()=>Promise<string>; browserSignIn?:{url:string}; cancelSignIn?:()=>void; busy: boolean; error: string; signIn: () => Promise<void>; signOut: () => Promise<void> };
const AccountContext = createContext<Account | null>(null);
const config = readAuthConfig(import.meta.env);

const firebaseConfig=readFirebaseConfig(import.meta.env);
export function AccountProvider({ children }: { children: ReactNode }) {
 return firebaseConfig?<FirebaseAccountProvider>{children}</FirebaseAccountProvider>:<LocalAccountProvider>{children}</LocalAccountProvider>;
}
function LocalAccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<{id:string;email?:string}|null>(null);
  const [busy, setBusy] = useState(Boolean(config));
  const [error, setError] = useState('');
  useEffect(() => {
    if (!config) return;
    const client = getGoogleAuthClient(config);
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (active) setUser(session?.user ?? null);
    });
    void initializeGoogleAuth(client).then(async () => {
      const { data, error: sessionError } = await client.auth.getSession();
      if (active) {
        if (sessionError) setError('Your account session could not be restored. Please sign in again.');
        setUser(data.session?.user ?? null);
      }
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Google sign-in could not finish. Please try again.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const signIn = async () => {
    if (!config || busy) return;
    setError(''); setBusy(true);
    try {
      const { error: signInError } = await getGoogleAuthClient(config).auth.signInWithOAuth({
        provider: 'google', options: { redirectTo: googleRedirectUrl(window.location.href), queryParams: { prompt: 'select_account' } },
      });
      if (signInError) throw signInError;
    } catch { setError('Google sign-in could not start. Please try again. If it continues, the Google provider configuration needs attention.'); }
    finally { setBusy(false); }
  };
  const signOut = async () => {
    if (!config || busy) return;
    setError(''); setBusy(true);
    try {
      const { error: signOutError } = await getGoogleAuthClient(config).auth.signOut({ scope: 'local' });
      if (signOutError) throw signOutError;
      setUser(null);
    } catch { setError('Sign-out did not finish. Please try again.'); }
    finally { setBusy(false); }
  };
  return <AccountContext.Provider value={{ configured: Boolean(config), user, busy, error, signIn, signOut }}>{children}</AccountContext.Provider>;
}

function FirebaseAccountProvider({children}:{children:ReactNode}){
 const [user,setUser]=useState<{id:string;email?:string}|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState('');
 const [initializing,setInitializing]=useState(true),[browserSignIn,setBrowserSignIn]=useState<{url:string}>();
 const control=useRef<AbortController|null>(null);
 const auth=firebaseAuth(firebaseConfig!);
 useEffect(()=>{
  setPlatformAuthTokenProvider(async()=>{const current=auth.currentUser;return current?current.getIdToken():null;});
  return()=>{setPlatformAuthTokenProvider(null);};
 },[auth]);
 useEffect(()=>onAuthStateChanged(auth,current=>{setUser(current?{id:current.uid,email:current.email??undefined}:null);setInitializing(false);if(!control.current)setBusy(false);},()=>{setError('Your account could not be opened. Please sign in again.');setInitializing(false);setBusy(false);}),[auth]);
 useEffect(()=>()=>control.current?.abort(),[]);
 const signIn=async()=>{
  if(busy)return;
  const abort=new AbortController();control.current=abort;setBusy(true);setError('');
  try{
   if(isEmbeddedSignIn()){
    const request=await createBrowserSignIn(import.meta.env.DEV ? window.location.origin : BROWSER_SIGNIN_ORIGIN);abort.signal.throwIfAborted();
    setBrowserSignIn({url:request.url});
    await openSignInBrowser(request.url).catch(reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:'Open the sign-in link in your usual browser.');});
    const result=await claimBrowserSignIn(firebaseConfig!.cloudApi,request.verifier,abort.signal);abort.signal.throwIfAborted();
    const signed=await signInWithCredential(auth,GoogleAuthProvider.credential(result.googleIdToken));
    if(abort.signal.aborted||signed.user.uid!==result.uid){await firebaseSignOut(auth);throw new Error('The browser sign-in did not match this request. Start again.');}
   }else{
    const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});await signInWithPopup(auth,provider);
   }
  }catch(reason){
   if(!abort.signal.aborted){const code=reason&&typeof reason==='object'&&'code' in reason?String(reason.code):'';setError(code==='auth/popup-blocked'?'The sign-in window was blocked. Allow pop-ups for DayWear and try again.':code==='auth/popup-closed-by-user'?'The sign-in window closed before completion. Continue with Google to try again.':reason instanceof Error?reason.message:'Google sign-in did not finish. Please try again.');}
  }finally{if(control.current===abort){control.current=null;setBrowserSignIn(undefined);setBusy(false);}}
 };
 const signOut=async()=>{setBusy(true);setError('');try{await firebaseSignOut(auth);setUser(null);}catch{setError('Sign-out did not finish. Try again.');}finally{setBusy(false)}};
 const getToken=async()=>{const current=auth.currentUser;if(!current||current.uid!==user?.id)throw new Error('Please sign in again.');return current.getIdToken();};
 return <AccountContext.Provider value={{configured:true,user,initializing,browserSignIn,cancelSignIn:()=>control.current?.abort(),busy,error,signIn,signOut,cloudScope:firebaseConfig!.projectId,cloudApi:firebaseConfig!.cloudApi,getToken}}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error('AccountProvider is required.');
  return account;
}

export function useOptionalAccount() {
  return useContext(AccountContext);
}

export function AccountButton({ onClick }: { onClick: () => void }) {
  const { user, configured } = useAccount();
  return <button className="account-button" type="button" onClick={onClick} aria-label={user ? `Account settings for ${user.email ?? 'signed-in user'}` : 'Account settings'}>{user ? 'Account' : configured ? 'Sign in' : 'Account'}</button>;
}

export function AccountSettings() {
  const { configured, user, busy, error, signIn, signOut, cloudScope, browserSignIn, cancelSignIn } = useAccount();
  const headingId=useId();
  const [launchNotice,setLaunchNotice]=useState('');
  return <section className="account-settings" aria-labelledby={headingId}>
    <h3 id={headingId}>Your account</h3>
    {user ? <><p>Signed in as <strong>{user.email ?? 'Google account'}</strong>.</p><button type="button" className="button" disabled={busy} onClick={() => void signOut()}>{busy ? 'Signing out…' : 'Sign out on this browser'}</button></>
      : <><p>{configured ? 'Use your Google account to sign in to DayWear.' : 'Google sign-in is waiting for setup on this installation.'}</p><button className="google-sign-in" type="button" disabled={!configured || busy} onClick={() => void signIn()}><span aria-hidden="true">G</span>{busy ? 'Connecting…' : 'Continue with Google'}</button></>}
    {browserSignIn&&<div className="browser-signin-pending" role="status"><p>Choose your Google account in your browser. Your wardrobe will open here automatically.</p><button type="button" className="text-button" onClick={()=>void openSignInBrowser(browserSignIn.url).catch(reason=>setLaunchNotice(reason.message))}>Open browser again</button><button type="button" className="text-button" onClick={()=>void navigator.clipboard.writeText(browserSignIn.url).then(()=>setLaunchNotice('Sign-in link copied. Open it in your usual browser.'),()=>setLaunchNotice('The link could not be copied. Try opening your browser again.'))}>Copy sign-in link</button><button type="button" className="text-button" onClick={cancelSignIn}>Cancel sign-in</button>{launchNotice&&<p>{launchNotice}</p>}</div>}
    <p className="account-local-notice">{cloudScope?'Your account has a separate private cloud wardrobe. Importing this laptop’s local collection requires your confirmation.':'Your closet and wishlist are still saved in this browser. Signing in does not upload or sync them. Anyone using this browser can see these local pieces, including after sign-out.'}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
