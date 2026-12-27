import { useEffect, useRef, useState } from 'react';
import { GoogleAuthProvider, getRedirectResult, signInWithRedirect } from 'firebase/auth';
import { firebaseAuth, readFirebaseConfig } from '../lib/firebase-auth';
import { browserSignInDeadline, readBrowserChallenge } from '../lib/browser-signin';
import './account.css';

export function BrowserSignIn() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);
  const config = readFirebaseConfig(import.meta.env);
  const challenge = readBrowserChallenge(window.location);
  const deadline = browserSignInDeadline(window.location);
  const storageKey = `daywear-signin:${challenge}`;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      if (!config || !challenge || window.self !== window.top) throw new Error('Start sign-in from your DayWear sidebar.');
      const checkDeadline = () => {
        const remaining = deadline - Date.now();
        if (remaining < 8000 || remaining > 125000) throw new Error('This sign-in request expired. Start again from DayWear.');
      };
      checkDeadline();
      const auth = firebaseAuth(config);
      const result = await getRedirectResult(auth);
      checkDeadline();
      if (!result) {
        if (sessionStorage.getItem(storageKey)) throw new Error('Google sign-in did not finish. Start again from DayWear.');
        sessionStorage.setItem(storageKey, 'choosing-account');
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await signInWithRedirect(auth, provider);
        return;
      }
      // A cached Firebase session alone never connects another sidebar.
      if (sessionStorage.getItem(storageKey) !== 'choosing-account') throw new Error('This Google sign-in did not start in this browser. Start again from DayWear.');
      sessionStorage.setItem(storageKey, 'connecting');
      const token = GoogleAuthProvider.credentialFromResult(result)?.idToken;
      if (!token) throw new Error('Google did not return a sign-in credential. Start again from DayWear.');
      const response = await fetch(`${config.cloudApi}/v1/auth/handoff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await result.user.getIdToken()}` },
        body: JSON.stringify({ challenge, googleIdToken: token }),
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      if (!response.ok) throw new Error(response.status === 403 ? 'This Google account does not have access to your DayWear wardrobe. Start again and choose your owner account.' : 'Could not finish sign-in. Start again from DayWear.');
      sessionStorage.removeItem(storageKey);
      setDone(true);
    })().catch(reason => {
      sessionStorage.removeItem(storageKey);
      setError(reason instanceof Error ? reason.message : 'Google sign-in did not finish. Start again from DayWear.');
    });
  }, [config, challenge, deadline, storageKey]);
  return <main className="browser-signin"><section className="account-settings">
    <h1>{done ? 'Signed in to DayWear' : error ? 'Sign-in could not finish' : 'Opening Google'}</h1>
    {error ? <p className="account-error" role="alert">{error}</p> : <p role="status">{done ? 'Your wardrobe is loading in the sidebar. You can close this tab.' : 'Choose your Google account. Your wardrobe will load automatically.'}</p>}
  </section></main>;
}
