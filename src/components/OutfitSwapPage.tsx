import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  OutfitSessionCandidate,
  OutfitSessionGarment,
  OutfitSessionResponse,
  SwapSlotKey,
} from '../../platform/service';
import { PlatformApiError, platformApi } from '../lib/platform-client';
import { DaywearBrand } from './DaywearBrand';
import { useAccount } from './account-session';
import './outfit-swap-page.css';

const SLOT_LABELS: Record<SwapSlotKey, { short: string; title: string; optional: boolean }> = {
  headwear: { short: 'HEADWEAR', title: 'Headwear', optional: true },
  top: { short: 'TOP', title: 'Top', optional: false },
  layer: { short: 'LAYER', title: 'Layer', optional: true },
  bottom: { short: 'BOTTOM', title: 'Bottom', optional: false },
  footwear: { short: 'SHOES', title: 'Footwear', optional: false },
  accessory: { short: 'ACCESSORY', title: 'Accessory', optional: true },
};

const SLOT_DISPLAY_ORDER: SwapSlotKey[] = ['headwear', 'top', 'layer', 'bottom', 'footwear', 'accessory'];

const SWATCH_HEX: Record<string, string> = {
  black: '#1f2023',
  charcoal: '#3a3d42',
  gray: '#8a8e94',
  white: '#f4f3ee',
  cream: '#e8e0cf',
  beige: '#d6c6ac',
  khaki: '#b8a586',
  brown: '#6b4c37',
  navy: '#1e2c44',
  indigo: '#243454',
  blue: '#3b6496',
  light_blue: '#8fb3d4',
  olive: '#5b6344',
  burgundy: '#662432',
  maroon: '#68212b',
  red: '#a32828',
  mauve: '#9f838b',
  clear: '#d4dce3',
};

function swatchColor(color: string): string {
  return SWATCH_HEX[color.toLowerCase()] ?? '#78716c';
}

function formatWeatherLabel(weather?: OutfitSessionResponse['session']['weather']): string | null {
  if (!weather) return null;
  const parts: string[] = [];
  if (typeof weather.low_f === 'number' && typeof weather.high_f === 'number') {
    parts.push(`${Math.round(weather.low_f)}–${Math.round(weather.high_f)}°F`);
  } else if (typeof weather.temp_f === 'number') {
    parts.push(`${Math.round(weather.temp_f)}°F`);
  } else if (typeof weather.high_f === 'number') {
    parts.push(`${Math.round(weather.high_f)}°F`);
  } else if (typeof weather.low_f === 'number') {
    parts.push(`${Math.round(weather.low_f)}°F`);
  }
  if (weather.conditions?.length) {
    parts.push(weather.conditions.slice(0, 2).join(', '));
  }
  return parts.length ? parts.join(' · ') : null;
}

function sortBySlotOrder(items: OutfitSessionGarment[]): OutfitSessionGarment[] {
  return [...items].sort(
    (a, b) => SLOT_DISPLAY_ORDER.indexOf(a.slot) - SLOT_DISPLAY_ORDER.indexOf(b.slot),
  );
}

export interface OutfitSwapPageProps {
  outfitToken?: string;
  outfitId?: string;
}

export function OutfitSwapPage({ outfitToken, outfitId }: OutfitSwapPageProps) {
  const account = useAccount();
  const [sessionData, setSessionData] = useState<OutfitSessionResponse | null>(null);
  const [activeItems, setActiveItems] = useState<OutfitSessionGarment[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<SwapSlotKey>('top');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'locked' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedOutfitId, setSavedOutfitId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');

  const loadSession = useCallback(async () => {
    setPhase('loading');
    setErrorMessage('');
    try {
      const data = await platformApi.getOutfitSession({ outfitToken, outfitId });
      setSessionData(data);
      const sorted = sortBySlotOrder(data.current_items);
      setActiveItems(sorted);
      const initialFocus =
        sorted.find(item => item.slot === 'top') ??
        sorted[0] ??
        null;
      setSelectedSlot(initialFocus?.slot ?? 'top');
      setSelectedItemId(initialFocus?.id ?? null);
      setSavedOutfitId(null);
      setSaveError('');
      setPhase('ready');
    } catch (err) {
      if (err instanceof PlatformApiError && (err.status === 401 || err.status === 403)) {
        setSessionData(null);
        setActiveItems([]);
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

  const initialIds = sessionData?.session.initial_item_ids ?? [];
  const isModified = useMemo(() => {
    if (!sessionData) return false;
    const a = [...activeItems.map(i => i.id)].sort();
    const b = [...initialIds].sort();
    return a.length !== b.length || a.some((id, idx) => id !== b[idx]);
  }, [activeItems, initialIds, sessionData]);

  const slotCandidates: OutfitSessionCandidate[] = useMemo(() => {
    if (!sessionData) return [];
    return sessionData.slots[selectedSlot] ?? [];
  }, [sessionData, selectedSlot]);

  const activeInSelectedSlot = useMemo(() => {
    const byId = selectedItemId
      ? activeItems.find(item => item.id === selectedItemId && item.slot === selectedSlot)
      : undefined;
    return byId ?? activeItems.find(item => item.slot === selectedSlot) ?? null;
  }, [activeItems, selectedItemId, selectedSlot]);

  const hasLayer = activeItems.some(item => item.slot === 'layer');
  const hasLayerOptions = (sessionData?.slots.layer.length ?? 0) > 0;

  const selectSlotForItem = (item: OutfitSessionGarment) => {
    setSelectedSlot(item.slot);
    setSelectedItemId(item.id);
  };

  const swapCandidateIntoSlot = (candidate: OutfitSessionCandidate) => {
    setSavedOutfitId(null);
    setSaveError('');
    setActiveItems(prev => {
      // Remove duplicate if already present elsewhere
      const withoutDup = prev.filter(item => item.id !== candidate.id);
      const targetIdx = selectedItemId
        ? withoutDup.findIndex(item => item.id === selectedItemId && item.slot === selectedSlot)
        : withoutDup.findIndex(item => item.slot === selectedSlot);

      const nextList =
        targetIdx >= 0
          ? withoutDup.map((item, idx) => (idx === targetIdx ? candidate : item))
          : [...withoutDup, candidate];
      return sortBySlotOrder(nextList);
    });
    setSelectedItemId(candidate.id);
  };

  const cycleSlot = (direction: -1 | 1) => {
    if (!slotCandidates.length) return;
    const currentIdx = activeInSelectedSlot
      ? slotCandidates.findIndex(c => c.id === activeInSelectedSlot.id)
      : -1;
    const nextIdx =
      currentIdx < 0
        ? 0
        : (currentIdx + direction + slotCandidates.length) % slotCandidates.length;
    const nextCandidate = slotCandidates[nextIdx];
    if (nextCandidate) swapCandidateIntoSlot(nextCandidate);
  };

  const removeActiveFromSelectedSlot = () => {
    if (!activeInSelectedSlot) return;
    setSavedOutfitId(null);
    setSaveError('');
    setActiveItems(prev => prev.filter(item => item.id !== activeInSelectedSlot.id));
    setSelectedItemId(null);
  };

  const handleReset = () => {
    if (!sessionData) return;
    const sorted = sortBySlotOrder(sessionData.current_items);
    setActiveItems(sorted);
    const match = sorted.find(item => item.slot === selectedSlot) ?? sorted[0] ?? null;
    setSelectedItemId(match?.id ?? null);
    setSavedOutfitId(null);
    setSaveError('');
  };

  const handleSave = async () => {
    if (!sessionData || activeItems.length === 0 || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const result = await platformApi.saveOutfitSession(
        {
          item_ids: activeItems.map(item => item.id),
          name: sessionData.session.title,
          occasion: sessionData.session.occasion,
          place: sessionData.session.place,
          weather: sessionData.session.weather,
        },
        { outfitToken },
      );
      setSavedOutfitId(result.id);
    } catch (err) {
      if (err instanceof PlatformApiError && (err.status === 401 || err.status === 403)) {
        setPhase('locked');
        setErrorMessage(err.message);
        return;
      }
      setSaveError(err instanceof Error ? err.message : 'Could not save outfit.');
    } finally {
      setSaving(false);
    }
  };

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
          <main className="swap-state-card" role="status" aria-live="polite">
            <h1>Loading your fit…</h1>
            <p>Pulling your active pieces and weather-ranked swap options.</p>
          </main>
        </div>
      </div>
    );
  }

  if (phase === 'error' || !sessionData) {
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

  const headwearItems = activeItems.filter(item => item.slot === 'headwear');
  const topItems = activeItems.filter(item => item.slot === 'top');
  const layerItems = activeItems.filter(item => item.slot === 'layer');
  const bottomItems = activeItems.filter(item => item.slot === 'bottom');
  const footwearItems = activeItems.filter(item => item.slot === 'footwear');
  const accessoryItems = activeItems.filter(item => item.slot === 'accessory');
  const hasLayeredUpper = topItems.length + layerItems.length >= 2;

  const weatherLabel = formatWeatherLabel(sessionData.session.weather);
  const contextLine = [weatherLabel, sessionData.session.place].filter(Boolean).join(' · ');

  const renderStagePiece = (item: OutfitSessionGarment) => {
    const isSelected = selectedSlot === item.slot && (!selectedItemId || selectedItemId === item.id);
    return (
      <button
        key={`${item.slot}-${item.id}`}
        type="button"
        className={`swap-stage-item slot-${item.slot}${isSelected ? ' is-selected' : ''}`}
        aria-pressed={isSelected}
        aria-label={`Select ${SLOT_LABELS[item.slot].title}: ${item.name}`}
        onClick={() => selectSlotForItem(item)}
      >
        {item.resolved_photo_url ? (
          <img src={item.resolved_photo_url} alt={item.name} />
        ) : (
          <span className="swap-stage-placeholder">
            <span
              className="swap-stage-placeholder-dot"
              style={{ background: swatchColor(item.color_primary) }}
              aria-hidden="true"
            />
            <span>{item.name}</span>
          </span>
        )}
      </button>
    );
  };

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

        <header className="swap-header">
          <span className="swap-eyebrow">DAYWEAR · YOUR FIT</span>
          <h1 className="swap-title">{sessionData.session.title}</h1>
          {(contextLine || sessionData.session.occasion) && (
            <div className="swap-context-chips">
              {contextLine && <span className="swap-context-chip">{contextLine}</span>}
              {sessionData.session.occasion && (
                <span className="swap-context-chip">{sessionData.session.occasion}</span>
              )}
              <span className="swap-context-chip">
                {activeItems.length} {activeItems.length === 1 ? 'piece' : 'pieces'}
              </span>
            </div>
          )}
        </header>

        {/* Top Piece Strip */}
        <section className="swap-strip-section" aria-label="Active pieces">
          <span className="swap-section-kicker">PIECES</span>
          <div
            className="swap-piece-strip"
            role="region"
            aria-label="Active outfit pieces"
            tabIndex={0}
          >
            {activeItems.map(item => {
              const isSelected =
                selectedSlot === item.slot && (!selectedItemId || selectedItemId === item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`swap-piece-chip${isSelected ? ' is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => selectSlotForItem(item)}
                >
                  <span className="swap-chip-thumb" aria-hidden="true">
                    {item.resolved_photo_url ? (
                      <img src={item.resolved_photo_url} alt="" />
                    ) : (
                      <span
                        className="swap-chip-swatch"
                        style={{ background: swatchColor(item.color_primary) }}
                      />
                    )}
                  </span>
                  <span className="swap-chip-copy">
                    <span className="swap-chip-slot">{SLOT_LABELS[item.slot].short}</span>
                    <span className="swap-chip-name">{item.name}</span>
                  </span>
                </button>
              );
            })}

            {!hasLayer && hasLayerOptions && (
              <button
                type="button"
                className={`swap-piece-chip is-add${selectedSlot === 'layer' ? ' is-selected' : ''}`}
                aria-pressed={selectedSlot === 'layer'}
                onClick={() => {
                  setSelectedSlot('layer');
                  setSelectedItemId(null);
                }}
              >
                <span aria-hidden="true">+</span>
                <span>Layer</span>
              </button>
            )}
          </div>
        </section>

        <main className="swap-workspace">
          {/* Interactive Stacked Outfit Stage */}
          <section className="swap-stage-card" aria-label="Stacked outfit preview">
            <span className="swap-stage-hint">Tap any piece to swap</span>
            <div className={`swap-stack${accessoryItems.length ? ' has-accessories' : ''}`}>
              {headwearItems.length > 0 && (
                <div className="swap-stack-zone zone-headwear">
                  {headwearItems.map(renderStagePiece)}
                </div>
              )}

              {(topItems.length > 0 || layerItems.length > 0) && (
                <div className={`swap-stack-zone zone-upper${hasLayeredUpper ? ' is-layered' : ''}`}>
                  {topItems.map(renderStagePiece)}
                  {layerItems.map(renderStagePiece)}
                </div>
              )}

              {bottomItems.length > 0 && (
                <div className="swap-stack-zone zone-bottom">
                  {bottomItems.map(renderStagePiece)}
                </div>
              )}

              {footwearItems.length > 0 && (
                <div className="swap-stack-zone zone-footwear">
                  {footwearItems.map(renderStagePiece)}
                </div>
              )}
            </div>

            {accessoryItems.length > 0 && (
              <div className="swap-stage-accessories" aria-label="Accessories">
                {accessoryItems.map(renderStagePiece)}
              </div>
            )}
          </section>

          {/* Slot Swapper Tray */}
          <section className="swap-tray" aria-label={`Swap ${SLOT_LABELS[selectedSlot].title}`}>
            <div className="swap-tray-header">
              <div className="swap-tray-heading">
                <h2>{SLOT_LABELS[selectedSlot].title}</h2>
                <span className="swap-tray-count">
                  {slotCandidates.length} in closet
                </span>
              </div>
              <div className="swap-tray-controls">
                <button
                  type="button"
                  className="swap-pill-btn"
                  disabled={slotCandidates.length < 2}
                  onClick={() => cycleSlot(-1)}
                  aria-label={`Previous ${SLOT_LABELS[selectedSlot].title}`}
                >
                  Prev
                </button>
                <button
                  type="button"
                  className="swap-pill-btn"
                  disabled={slotCandidates.length < 2}
                  onClick={() => cycleSlot(1)}
                  aria-label={`Next ${SLOT_LABELS[selectedSlot].title}`}
                >
                  Next
                </button>
                {SLOT_LABELS[selectedSlot].optional && activeInSelectedSlot && (
                  <button
                    type="button"
                    className="swap-pill-btn is-remove"
                    onClick={removeActiveFromSelectedSlot}
                  >
                    Remove {SLOT_LABELS[selectedSlot].title.toLowerCase()}
                  </button>
                )}
              </div>
            </div>

            {slotCandidates.length === 0 ? (
              <p className="swap-tray-empty">
                No owned {SLOT_LABELS[selectedSlot].title.toLowerCase()} pieces available to swap.
              </p>
            ) : (
              <div className="swap-candidates-grid" role="list">
                {slotCandidates.map(candidate => {
                  const isActive = activeItems.some(item => item.id === candidate.id);
                  const meta = [candidate.brand, candidate.color_primary.replace(/_/g, ' ')]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      role="listitem"
                      className={`swap-candidate-card${isActive ? ' is-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => swapCandidateIntoSlot(candidate)}
                    >
                      <span className="swap-candidate-thumb" aria-hidden="true">
                        {candidate.resolved_photo_url ? (
                          <img src={candidate.resolved_photo_url} alt="" loading="lazy" />
                        ) : (
                          <span
                            className="swap-stage-placeholder-dot"
                            style={{ background: swatchColor(candidate.color_primary) }}
                          />
                        )}
                      </span>
                      <span className="swap-candidate-badges">
                        {isActive && <span className="swap-badge-active">Wearing</span>}
                        {candidate.weather_fit && (
                          <span className="swap-badge-weather">
                            {candidate.weather_fit_label || 'Weather fit'}
                          </span>
                        )}
                      </span>
                      <span className="swap-candidate-name">{candidate.name}</span>
                      {meta && <span className="swap-candidate-meta">{meta}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Sticky Bottom Action Bar */}
      <footer className="swap-action-bar">
        <div className="swap-action-bar-inner">
          <div
            className={`swap-action-status${savedOutfitId ? ' is-saved' : saveError ? ' is-error' : ''}`}
            role="status"
            aria-live="polite"
          >
            {saveError ? (
              saveError
            ) : savedOutfitId ? (
              <strong>Saved to DayWear</strong>
            ) : isModified ? (
              <>
                <strong>Modified fit</strong> · {activeItems.length} pieces
              </>
            ) : (
              <>
                {activeItems.length} {activeItems.length === 1 ? 'piece' : 'pieces'} ready
              </>
            )}
          </div>
          <div className="swap-action-buttons">
            {isModified && (
              <button
                type="button"
                className="swap-btn-secondary"
                disabled={saving}
                onClick={handleReset}
              >
                Reset
              </button>
            )}
            <button
              type="button"
              className={`swap-btn-primary${savedOutfitId ? ' is-saved' : ''}`}
              disabled={saving || activeItems.length === 0}
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving…' : savedOutfitId ? 'Saved' : 'Save outfit'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default OutfitSwapPage;
