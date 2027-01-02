import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OutfitSessionResponse } from '../../platform/service';
import { buildOutfitWidgetPayload } from '../../platform/outfit-widget-data';
import { PlatformApiError, platformApi } from '../lib/platform-client';
import { OutfitWidgetView } from '../outfit-widget/OutfitWidgetView';
import type { OutfitWidgetOptions } from '../outfit-widget/widget';
import { DaywearBrand } from './DaywearBrand';
import { useAccount } from './account-session';
import './outfit-swap-page.css';

export interface OutfitSwapPageProps {
  outfitToken?: string;
  outfitId?: string;
}

export function OutfitSwapPage({ outfitToken, outfitId }: OutfitSwapPageProps) {
  const account = useAccount();
  const [sessionData, setSessionData] = useState<OutfitSessionResponse | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'locked' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');

  const loadSession = useCallback(async () => {
    setPhase('loading');
    setErrorMessage('');
    try {
      const data = await platformApi.getOutfitSession({ outfitToken, outfitId });
      setSessionData(data);
      setPhase('ready');
    } catch (err) {
      if (err instanceof PlatformApiError && (err.status === 401 || err.status === 403)) {
        setSessionData(null);
        setErrorMessage(err.message);
        setPhase('locked');
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load this outfit.');
      setPhase('error');
    }
  }, [outfitToken, outfitId]);

  useEffect(() => {
    if (!outfitToken && account.initializing) return;
    void loadSession();
  }, [outfitToken, account.initializing, account.user?.id, loadSession]);

  useEffect(() => {
    if (sessionData?.session.title) {
      document.title = `${sessionData.session.title} · DayWear`;
    } else {
      document.title = 'Swap Outfit · DayWear';
    }
  }, [sessionData?.session.title]);

  const widgetPayload = useMemo(() => (sessionData ? buildOutfitWidgetPayload(sessionData) : null), [sessionData]);

  const handleSave = useCallback<NonNullable<OutfitWidgetOptions['onSave']>>(
    async ({ item_ids }) => {
      if (!sessionData) return { ok: false, message: 'Outfit is not loaded.' };
      try {
        await platformApi.saveOutfitSession(
          {
            item_ids,
            name: sessionData.session.title,
            occasion: sessionData.session.occasion,
            place: sessionData.session.place,
            weather: sessionData.session.weather,
          },
          { outfitToken },
        );
        return { ok: true, message: 'Saved to DayWear' };
      } catch (err) {
        if (err instanceof PlatformApiError && (err.status === 401 || err.status === 403)) {
          setPhase('locked');
          setErrorMessage(err.message);
          return { ok: false, message: err.message };
        }
        return { ok: false, message: err instanceof Error ? err.message : 'Could not save outfit.' };
      }
    },
    [sessionData, outfitToken],
  );

  // Locked / Expired / Unauthenticated state — zero closet data shown
  if (phase === 'locked') {
    return (
      <div className="swap-page">
        <div className="swap-shell">
          <div className="swap-topbar">
            <a className="swap-brand-link" href="/">
              <DaywearBrand />
            </a>
          </div>
          <main className="swap-state-card" role="alert">
            <div className="swap-state-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            </div>
            <h1>{outfitToken ? 'This outfit link has expired' : 'Sign in to open this outfit'}</h1>
            <p>
              {outfitToken
                ? 'For your privacy, interactive DayWear outfit links expire automatically. Ask your assistant for a fresh link or sign in to your DayWear account.'
                : 'This outfit belongs to a private DayWear closet. Sign in with your owner account to view and swap pieces.'}
            </p>
            {errorMessage && (
              <p style={{ fontSize: 12, color: '#78716c' }}>{errorMessage}</p>
            )}
            <div className="swap-state-actions">
              {account.configured && !account.user && (
                <button
                  type="button"
                  className="swap-btn-primary"
                  disabled={account.busy}
                  onClick={() => void account.signIn()}
                >
                  {account.busy ? 'Signing in…' : 'Sign in with Google'}
                </button>
              )}
              <a className="swap-closet-link" href="/">
                Open DayWear
              </a>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (phase === 'loading') {
    return (
      <div className="swap-page">
        <div className="swap-shell">
          <div className="swap-topbar">
            <a className="swap-brand-link" href="/">
              <DaywearBrand />
            </a>
          </div>
          <main className="swap-skeleton" role="status" aria-live="polite" aria-busy="true">
            <span className="swap-skel swap-skel-title" />
            <span className="swap-skel swap-skel-chip" />
            <span className="swap-skel swap-skel-stage" />
            <span className="swap-skel swap-skel-bar" />
            <p className="swap-skel-copy">Loading your fit…</p>
          </main>
        </div>
      </div>
    );
  }

  if (phase === 'error' || !sessionData || !widgetPayload) {
    return (
      <div className="swap-page">
        <div className="swap-shell">
          <div className="swap-topbar">
            <a className="swap-brand-link" href="/">
              <DaywearBrand />
            </a>
          </div>
          <main className="swap-state-card" role="alert">
            <h1>Could not load outfit</h1>
            <p>{errorMessage || 'Something went wrong while loading this outfit session.'}</p>
            <div className="swap-state-actions">
              <button type="button" className="swap-btn-primary" onClick={() => void loadSession()}>
                Try again
              </button>
              <a className="swap-closet-link" href="/">
                Open DayWear
              </a>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="swap-page">
      <div className="swap-shell">
        <div className="swap-topbar">
          <a className="swap-brand-link" href="/">
            <DaywearBrand />
          </a>
          <a className="swap-closet-link" href="/">
            Full closet
          </a>
        </div>
        {widgetPayload && <OutfitWidgetView payload={widgetPayload} onSave={handleSave} wide />}
      </div>
    </div>
  );
}

export default OutfitSwapPage;
