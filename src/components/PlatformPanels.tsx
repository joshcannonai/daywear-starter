import { useEffect, useState, type FormEvent } from 'react';
import { enrichCatalogItem, getUncertainFields } from '../../platform/enrichment';
import {
  CONDITIONS,
  FORMALITIES,
  LAUNDRY_STATUSES,
  LOCATIONS,
  PREFERENCES,
  WEATHER_TAGS,
  type ClosetGap,
  type Formality,
  type GarmentCondition,
  type GarmentLocation,
  type GarmentRecord,
  type ItemProposal,
  type LaundryStatus,
  type OwnerPreference,
  type ProductCandidate,
  type ProductScoreBreakdown,
  type StyleProfile,
  type WarmthLevel,
  type WeatherTag,
} from '../../platform/schema';
import type { Garment } from '../lib/demo-types';
import { PlatformApiError, platformApi } from '../lib/platform-client';
import { Button } from '../prototypes/shared';
import { useOptionalAccount } from './account-session';
import './PlatformPanels.css';

function isAuthError(error: unknown): error is PlatformApiError {
  return error instanceof PlatformApiError && (error.status === 401 || error.status === 403);
}

function PlatformAuthNotice({ status, panelName }: { status: 401 | 403; panelName: string }) {
  const account = useOptionalAccount();
  if (status === 403) {
    return (
      <div className="platform-panel" role="alert">
        <p className="platform-muted">
          This signed-in account does not have owner access to {panelName}.
        </p>
      </div>
    );
  }
  return (
    <div className="platform-panel" role="status">
      <p className="platform-muted">
        Sign in with your DayWear owner account to view and manage {panelName}.
      </p>
      {account?.configured && !account.user && (
        <div className="platform-actions-row">
          <Button primary disabled={account.busy} onClick={() => void account.signIn()}>
            {account.busy ? 'Connecting…' : 'Continue with Google'}
          </Button>
        </div>
      )}
      {account?.error && (
        <p className="platform-muted" role="alert">
          {account.error}
        </p>
      )}
    </div>
  );
}

export function GarmentStructuredMetadata({ garment }: { garment: Garment }) {
  const account = useOptionalAccount();
  const [record, setRecord] = useState<GarmentRecord>(() =>
    enrichCatalogItem({
      id: garment.id,
      name: garment.name,
      category: garment.category,
      subtype: garment.subtype,
      color: garment.color,
      material: garment.material,
      brand: garment.brand,
      size: garment.size,
      source: garment.source,
      wardrobeStatus: garment.wardrobeStatus,
      catalogDescription: garment.catalogDescription,
      catalogFitNote: garment.catalogFitNote,
      sourceUrl: garment.sourceUrl,
      image: garment.image,
      backImage: garment.backImage,
      videoEvidence: garment.videoEvidence,
    }),
  );
  const [statusMessage, setStatusMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    platformApi
      .getItem(garment.id)
      .then(res => {
        if (active) setRecord(res.item);
      })
      .catch(() => {
        // Fallback to locally enriched record when backend isn't running
      });
    return () => {
      active = false;
    };
  }, [garment.id, account?.user?.id]);

  const uncertain = getUncertainFields(record);

  async function savePatch(patch: Record<string, unknown>, label = 'Saved as owner-confirmed') {
    setSaving(true);
    setStatusMessage('');
    try {
      const res = await platformApi.patchItem(record.id, patch, 'owner');
      setRecord(res.item);
      setStatusMessage(label);
    } catch (err) {
      // Local optimistic update fallback
      setRecord(prev => ({
        ...prev,
        ...patch,
        owner_confirmed_fields: [...new Set([...prev.owner_confirmed_fields, ...Object.keys(patch)])],
        field_confidence: {
          ...prev.field_confidence,
          ...Object.fromEntries(Object.keys(patch).map(k => [k, 1])),
        },
        updated_by: 'owner',
      }));
      setStatusMessage(
        isAuthError(err) && err.status === 401
          ? `${label} (local — sign in to save to your closet)`
          : `${label} (local)`,
      );
    } finally {
      setSaving(false);
    }
  }

  function toggleWeather(tag: WeatherTag) {
    const next = record.weather_ok.includes(tag)
      ? record.weather_ok.filter(t => t !== tag)
      : [...record.weather_ok, tag];
    void savePatch({ weather_ok: next }, 'Weather updated');
  }

  return (
    <details className="fit-profile" open>
      <summary>Structured garment metadata &amp; availability</summary>
      <div className="platform-panel">
        <div className="platform-pill-row" aria-label="Structured attributes">
          <span className="platform-pill">Warmth W{record.warmth} ({record.temp_min_f}–{record.temp_max_f}°F)</span>
          <span className="platform-pill">{record.formality.replace(/_/g, ' ')}</span>
          <span className="platform-pill">Fit: {record.fit}</span>
          <span className="platform-pill">Preference: {record.preference.replace(/_/g, ' ')}</span>
          <span className={`platform-pill cond-${record.condition}`}>Condition: {record.condition}</span>
          <span className="platform-pill">Laundry: {record.laundry_status}</span>
          <span className="platform-pill">
            Location: {record.location}
            {record.packed_in ? ` (${record.packed_in})` : ''}
          </span>
        </div>
        {record.condition_notes && <p className="platform-muted">{record.condition_notes}</p>}

        <div className="platform-grid-2">
          <label className="platform-field">
            Warmth (1–5)
            <select
              value={record.warmth}
              disabled={saving}
              onChange={e => void savePatch({ warmth: Number(e.target.value) as WarmthLevel })}
            >
              <option value={1}>1 · Light (70°F+)</option>
              <option value={2}>2 · Mild (55–75°F)</option>
              <option value={3}>3 · Mid layer (45–65°F)</option>
              <option value={4}>4 · Warm coat (35–55°F)</option>
              <option value={5}>5 · Heavy winter (&lt;35°F)</option>
            </select>
          </label>

          <label className="platform-field">
            Formality
            <select
              value={record.formality}
              disabled={saving}
              onChange={e => void savePatch({ formality: e.target.value as Formality })}
            >
              {FORMALITIES.map(f => (
                <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>

          <label className="platform-field">
            Preference
            <select
              value={record.preference}
              disabled={saving}
              onChange={e => void savePatch({ preference: e.target.value as OwnerPreference })}
            >
              {PREFERENCES.map(p => (
                <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>

          <label className="platform-field">
            Condition
            <select
              value={record.condition}
              disabled={saving}
              onChange={e => void savePatch({ condition: e.target.value as GarmentCondition })}
            >
              {CONDITIONS.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="platform-field">
            Laundry status
            <select
              value={record.laundry_status}
              disabled={saving}
              onChange={e => void savePatch({ laundry_status: e.target.value as LaundryStatus })}
            >
              {LAUNDRY_STATUSES.map(l => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </label>

          <label className="platform-field">
            Location
            <select
              value={record.location}
              disabled={saving}
              onChange={e => void savePatch({ location: e.target.value as GarmentLocation })}
            >
              {LOCATIONS.map(l => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <p className="platform-muted">Weather suitability</p>
          <div className="platform-pill-row">
            {WEATHER_TAGS.map(tag => {
              const active = record.weather_ok.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className={`platform-pill ${active ? 'confirmed' : ''}`}
                  aria-pressed={active}
                  disabled={saving}
                  onClick={() => toggleWeather(tag)}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        {uncertain.length > 0 && (
          <div className="platform-section">
            <strong>Uncertain extracted fields ({uncertain.length})</strong>
            <p className="platform-muted">Confirming locks a field against future agent overwrites.</p>
            <div className="platform-pill-row">
              {uncertain.map(entry => (
                <button
                  key={entry.field}
                  type="button"
                  className="button"
                  disabled={saving}
                  onClick={() =>
                    void savePatch(
                      { [entry.field]: entry.value ?? '' },
                      `Confirmed ${entry.field}`,
                    )
                  }
                >
                  Confirm {entry.field}: {String(entry.value || 'empty')} ({Math.round(entry.confidence * 100)}%)
                </button>
              ))}
            </div>
          </div>
        )}
        {statusMessage && <p role="status" className="platform-muted">{statusMessage}</p>}
      </div>
    </details>
  );
}

export function ReviewQueuePanel() {
  const account = useOptionalAccount();
  const [items, setItems] = useState<GarmentRecord[]>([]);
  const [proposals, setProposals] = useState<ItemProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [authStatus, setAuthStatus] = useState<401 | 403 | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});

  async function refresh() {
    setLoading(true);
    setAuthStatus(null);
    setStatus('');
    try {
      const [itemsRes, proposalsRes] = await Promise.all([
        platformApi.listItems({ wardrobe_status: 'owned' }),
        platformApi.listProposals('pending'),
      ]);
      setItems(itemsRes.items);
      setProposals(proposalsRes.proposals);
    } catch (err) {
      if (isAuthError(err)) {
        setAuthStatus(err.status as 401 | 403);
        setItems([]);
        setProposals([]);
      } else {
        setStatus('Backend review queue unavailable in static mode.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [account?.user?.id]);

  const reviewItems = items
    .map(item => ({ item, uncertain: getUncertainFields(item) }))
    .filter(entry => entry.uncertain.length > 0);

  async function confirmField(item: GarmentRecord, field: string, value: unknown) {
    try {
      const res = await platformApi.patchItem(item.id, { [field]: value }, 'owner');
      setItems(prev => prev.map(g => (g.id === item.id ? res.item : g)));
      setStatus(`Confirmed ${field} on ${item.name} (protected from agent overwrites).`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not confirm field.');
    }
  }

  async function handleProposal(id: string, decision: 'approve' | 'reject') {
    try {
      await platformApi.reviewProposal(id, decision);
      setProposals(prev => prev.filter(p => p.id !== id));
      setStatus(decision === 'approve' ? 'Proposal added to your wardrobe.' : 'Proposal dismissed.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not review proposal.');
    }
  }

  if (loading) return <p role="status">Loading review queue…</p>;
  if (authStatus) return <PlatformAuthNotice status={authStatus} panelName="your review queue" />;

  return (
    <div className="platform-panel">
      {status && <p role="status" className="platform-muted">{status}</p>}

      {proposals.length > 0 && (
        <section className="platform-section">
          <h3>Pending agent proposals ({proposals.length})</h3>
          <p className="platform-muted">Agents can propose pieces from photos, receipts, or URLs, but never add or delete pieces silently.</p>
          {proposals.map(prop => (
            <article key={prop.id} className="platform-review-row">
              <div className="platform-review-header">
                <strong>{prop.item.name}</strong>
                <span className="platform-pill agent-badge">{prop.source_kind} · {prop.proposed_by}</span>
              </div>
              {prop.rationale && <p className="platform-muted">{prop.rationale}</p>}
              <div className="platform-actions-row">
                <Button primary onClick={() => void handleProposal(prop.id, 'approve')}>Add to closet</Button>
                <Button onClick={() => void handleProposal(prop.id, 'reject')}>Dismiss</Button>
              </div>
            </article>
          ))}
        </section>
      )}

      <section className="platform-section">
        <h3>Review uncertain fields ({reviewItems.length} pieces)</h3>
        <p className="platform-muted">One-click confirm or edit low-confidence fields. Confirmed fields are locked as owner-verified.</p>
        {reviewItems.length === 0 ? (
          <p className="platform-muted">All fields are confirmed.</p>
        ) : (
          reviewItems.slice(0, 20).map(({ item, uncertain }) => (
            <article key={item.id} className="platform-review-row">
              <div className="platform-review-header">
                <strong>{item.name}</strong>
                <span className="platform-muted">{item.category} · {item.color_primary}</span>
              </div>
              {uncertain.slice(0, 3).map(entry => {
                const editKey = `${item.id}:${entry.field}`;
                const draft = edits[editKey] ?? String(entry.value ?? '');
                return (
                  <div key={entry.field} className="platform-actions-row">
                    <span className="platform-pill">
                      {entry.field} ({Math.round(entry.confidence * 100)}%)
                    </span>
                    <input
                      aria-label={`${item.name} ${entry.field}`}
                      value={draft}
                      placeholder={`Enter ${entry.field}`}
                      onChange={e => setEdits(prev => ({ ...prev, [editKey]: e.target.value }))}
                    />
                    <Button
                      onClick={() =>
                        void confirmField(
                          item,
                          entry.field,
                          entry.field === 'warmth' ? Number(draft) || item.warmth : draft,
                        )
                      }
                    >
                      Confirm
                    </Button>
                  </div>
                );
              })}
            </article>
          ))
        )}
      </section>
    </div>
  );
}

export function StyleProfilePanel({ compact = false }: { compact?: boolean }) {
  const account = useOptionalAccount();
  const [profile, setProfile] = useState<StyleProfile | null>(null);
  const [status, setStatus] = useState('');
  const [authStatus, setAuthStatus] = useState<401 | 403 | null>(null);
  const [saving, setSaving] = useState(false);

  const [paletteLikes, setPaletteLikes] = useState('');
  const [paletteAvoids, setPaletteAvoids] = useState('');
  const [archetypes, setArchetypes] = useState('');
  const [brandsFav, setBrandsFav] = useState('');
  const [brandsAvoid, setBrandsAvoid] = useState('');
  const [homeClimate, setHomeClimate] = useState('');
  const [activities, setActivities] = useState('');
  const [occasions, setOccasions] = useState('');
  const [formalityDefault, setFormalityDefault] = useState<Formality>('casual');
  const [newSizeCat, setNewSizeCat] = useState('footwear');
  const [newSizeBrand, setNewSizeBrand] = useState('');
  const [newSizeVal, setNewSizeVal] = useState('');
  const [newSizeNote, setNewSizeNote] = useState('');

  useEffect(() => {
    let active = true;
    setAuthStatus(null);
    setStatus('');
    platformApi
      .getStyleProfile()
      .then(res => {
        if (!active) return;
        const p = res.style_profile;
        setProfile(p);
        setPaletteLikes(p.palette_likes.join(', '));
        setPaletteAvoids(p.palette_avoids.join(', '));
        setArchetypes(p.archetypes.join(', '));
        setBrandsFav(p.brands_favorite.join(', '));
        setBrandsAvoid(p.brands_avoid.join(', '));
        setHomeClimate(p.home_climate);
        setActivities(p.activities.join(', '));
        setOccasions(p.occasions.join(', '));
        setFormalityDefault(p.formality_default);
      })
      .catch(err => {
        if (!active) return;
        if (isAuthError(err)) {
          setAuthStatus(err.status as 401 | 403);
          setProfile(null);
        } else {
          setStatus('Style profile API unavailable in static mode.');
        }
      });
    return () => {
      active = false;
    };
  }, [account?.user?.id]);

  const splitList = (raw: string) =>
    raw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!profile) return;
    setSaving(true);
    setStatus('');
    try {
      const res = await platformApi.updateStyleProfile({
        palette_likes: splitList(paletteLikes),
        palette_avoids: splitList(paletteAvoids),
        archetypes: splitList(archetypes),
        brands_favorite: splitList(brandsFav),
        brands_avoid: splitList(brandsAvoid),
        home_climate: homeClimate.trim(),
        activities: splitList(activities),
        occasions: splitList(occasions),
        formality_default: formalityDefault,
        sizes: profile.sizes,
        budget_bands: profile.budget_bands,
      });
      setProfile(res.style_profile);
      setStatus('Style profile saved.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save style profile.');
    } finally {
      setSaving(false);
    }
  }

  function addSizeEntry() {
    if (!profile || !newSizeVal.trim()) return;
    setProfile({
      ...profile,
      sizes: [
        ...profile.sizes,
        {
          category: newSizeCat,
          brand: newSizeBrand.trim() || undefined,
          size: newSizeVal.trim(),
          fit_note: newSizeNote.trim() || undefined,
        },
      ],
    });
    setNewSizeBrand('');
    setNewSizeVal('');
    setNewSizeNote('');
  }

  const content = authStatus ? (
    <PlatformAuthNotice status={authStatus} panelName="your style profile" />
  ) : !profile ? (
    <p role="status" className="platform-muted">{status || 'Loading style profile…'}</p>
  ) : (
    <form className="platform-panel" onSubmit={save}>
      <section className="platform-section">
        <h3>Palette, archetypes &amp; brands</h3>
        <div className="platform-grid-2">
          <label className="platform-field">
            Liked palette (comma-separated)
            <input value={paletteLikes} onChange={e => setPaletteLikes(e.target.value)} />
          </label>
          <label className="platform-field">
            Avoided colors
            <input value={paletteAvoids} onChange={e => setPaletteAvoids(e.target.value)} />
          </label>
          <label className="platform-field">
            Style archetypes
            <input value={archetypes} onChange={e => setArchetypes(e.target.value)} />
          </label>
          <label className="platform-field">
            Default formality
            <select
              value={formalityDefault}
              onChange={e => setFormalityDefault(e.target.value as Formality)}
            >
              {FORMALITIES.map(f => (
                <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </label>
          <label className="platform-field">
            Favorite brands
            <input value={brandsFav} onChange={e => setBrandsFav(e.target.value)} />
          </label>
          <label className="platform-field">
            Avoided brands
            <input value={brandsAvoid} onChange={e => setBrandsAvoid(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="platform-section">
        <h3>Climate, activities &amp; occasions</h3>
        <label className="platform-field">
          Home climate
          <input value={homeClimate} onChange={e => setHomeClimate(e.target.value)} />
        </label>
        <div className="platform-grid-2">
          <label className="platform-field">
            Activities
            <input value={activities} onChange={e => setActivities(e.target.value)} />
          </label>
          <label className="platform-field">
            Occasions
            <input value={occasions} onChange={e => setOccasions(e.target.value)} />
          </label>
        </div>
      </section>

      <section className="platform-section">
        <h3>Recorded sizes ({profile.sizes.length})</h3>
        <div className="platform-pill-row">
          {profile.sizes.map((s, idx) => (
            <span key={`${s.category}-${s.brand ?? ''}-${idx}`} className="platform-pill">
              {s.category} {s.brand ? `· ${s.brand}` : ''}: <strong>{s.size}</strong>
            </span>
          ))}
        </div>
        <div className="platform-actions-row" style={{ marginTop: 10 }}>
          <select value={newSizeCat} onChange={e => setNewSizeCat(e.target.value)} aria-label="Size category">
            <option value="top">top</option>
            <option value="bottom">bottom</option>
            <option value="outerwear">outerwear</option>
            <option value="footwear">footwear</option>
            <option value="accessory">accessory</option>
          </select>
          <input placeholder="Brand (optional)" value={newSizeBrand} onChange={e => setNewSizeBrand(e.target.value)} />
          <input placeholder="Size (e.g. 11 US)" value={newSizeVal} onChange={e => setNewSizeVal(e.target.value)} />
          <input placeholder="Fit note" value={newSizeNote} onChange={e => setNewSizeNote(e.target.value)} />
          <Button onClick={addSizeEntry}>Add size</Button>
        </div>
      </section>

      <section className="platform-section">
        <h3>Budget bands (USD) &amp; safety rules</h3>
        <div className="platform-pill-row">
          {Object.entries(profile.budget_bands).map(([cat, band]) => (
            <span key={cat} className="platform-pill">
              {cat}: ${band.min}–${band.max}
            </span>
          ))}
        </div>
        <p className="platform-muted" style={{ marginTop: 8 }}>
          Shopping safety locked: <strong>auto_purchase = false</strong>, owner approval required before any purchase.
        </p>
      </section>

      <div className="platform-actions-row">
        <button type="submit" className="button primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save style profile'}
        </button>
        {status && <span role="status" className="platform-muted">{status}</span>}
      </div>
    </form>
  );

  if (compact) {
    return (
      <details className="fit-profile">
        <summary>Style &amp; wardrobe profile</summary>
        {content}
      </details>
    );
  }
  return content;
}

export function GapsAndShoppingPanel() {
  const account = useOptionalAccount();
  const [gaps, setGaps] = useState<ClosetGap[]>([]);
  const [selectedGap, setSelectedGap] = useState<ClosetGap | null>(null);
  const [products, setProducts] = useState<ProductCandidate[]>([]);
  const [scores, setScores] = useState<Record<string, ProductScoreBreakdown>>({});
  const [preview, setPreview] = useState<{
    productName: string;
    score: ProductScoreBreakdown;
    pngBase64: string;
  } | null>(null);
  const [status, setStatus] = useState('');
  const [authStatus, setAuthStatus] = useState<401 | 403 | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setAuthStatus(null);
    setStatus('');
    platformApi
      .analyzeGaps()
      .then(async res => {
        if (!active) return;
        setGaps(res.gaps);
        const firstGap = res.gaps[0] ?? null;
        setSelectedGap(firstGap);
        const found = await platformApi.findProducts({
          gap_id: firstGap?.id,
          limit: 8,
        });
        if (!active) return;
        setProducts(found.candidates);
        const scoreEntries = await Promise.all(
          found.candidates.slice(0, 6).map(async c => {
            const scored = await platformApi.scoreProduct(c.id);
            return [c.id, scored.score] as const;
          }),
        );
        if (active) setScores(Object.fromEntries(scoreEntries));
      })
      .catch(err => {
        if (!active) return;
        if (isAuthError(err)) {
          setAuthStatus(err.status as 401 | 403);
          setGaps([]);
          setProducts([]);
        } else {
          setStatus('Gaps & Shopping API unavailable in static mode.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account?.user?.id]);

  async function selectGap(gap: ClosetGap | null) {
    setSelectedGap(gap);
    setPreview(null);
    setStatus('');
    try {
      const found = await platformApi.findProducts({ gap_id: gap?.id, limit: 10 });
      setProducts(found.candidates);
      const scoreEntries = await Promise.all(
        found.candidates.slice(0, 6).map(async c => {
          const scored = await platformApi.scoreProduct(c.id);
          return [c.id, scored.score] as const;
        }),
      );
      setScores(Object.fromEntries(scoreEntries));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not search products.');
    }
  }

  async function handleTryWithCloset(product: ProductCandidate) {
    setStatus(`Rendering Try-with-Closet flat lay for ${product.name}…`);
    try {
      const res = await platformApi.previewProduct(product.id);
      setPreview({
        productName: product.name,
        score: res.score,
        pngBase64: res.png_base64,
      });
      setStatus('');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not render preview.');
    }
  }

  async function handleWishlist(product: ProductCandidate) {
    try {
      const res = await platformApi.addWishlistItem(product);
      setStatus(res.already_exists ? `${product.name} is already on your Wishlist.` : `Saved ${product.name} to Wishlist.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save to Wishlist.');
    }
  }

  async function handlePurchased(product: ProductCandidate) {
    try {
      await platformApi.markPurchased(product.id);
      setStatus(`Marked ${product.name} as purchased and moved to your Owned Closet.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not promote item.');
    }
  }

  if (loading) return <p role="status">Analyzing closet gaps and scoring recommendations…</p>;
  if (authStatus) return <PlatformAuthNotice status={authStatus} panelName="closet gaps & shopping" />;

  return (
    <div className="platform-panel">
      {status && <p role="status" className="platform-muted">{status}</p>}

      <section className="platform-section">
        <h3>Closet gaps ({gaps.length})</h3>
        <p className="platform-muted">Ranked against your NYC climate, travel patterns, and occasions.</p>
        <div className="platform-pill-row" style={{ marginBottom: 10 }}>
          <Button primary={!selectedGap} onClick={() => void selectGap(null)}>All recommendations</Button>
          {gaps.map(gap => (
            <button
              key={gap.id}
              type="button"
              className={`platform-pill priority-${gap.priority}`}
              aria-pressed={selectedGap?.id === gap.id}
              onClick={() => void selectGap(gap)}
            >
              {gap.category}: {gap.owned_count}/{gap.recommended_min} ({gap.priority})
            </button>
          ))}
        </div>
        {selectedGap && (
          <div className="platform-gap-card">
            <div className="platform-gap-header">
              <strong>{selectedGap.subtype_suggestion}</strong>
              <span className={`platform-pill priority-${selectedGap.priority}`}>Gap score {selectedGap.score}</span>
            </div>
            <p className="platform-muted">{selectedGap.reason}</p>
          </div>
        )}
      </section>

      {preview && (
        <section className="platform-flatlay-preview" aria-label="Try with Closet preview">
          <div className="platform-gap-header">
            <strong>Try with Closet · {preview.productName}</strong>
            <span className="platform-pill confirmed">Match {preview.score.overall_score}/100</span>
          </div>
          <p className="platform-muted">{preview.score.rationale}</p>
          <img
            src={`data:image/png;base64,${preview.pngBase64}`}
            alt={`Try with closet flat lay for ${preview.productName}`}
          />
        </section>
      )}

      <section className="platform-section">
        <h3>Style-scored recommendations ({products.length})</h3>
        <p className="platform-muted">No automated purchases. Prices are shown only with verified timestamps.</p>
        {products.map(product => {
          const score = scores[product.id];
          return (
            <article key={product.id} className="platform-product-card">
              <div className="platform-product-header">
                <div>
                  <strong>{product.name}</strong>
                  <p className="platform-muted">
                    {product.brand || product.category} · {product.color_primary}
                    {product.price !== null && product.price_checked_at
                      ? ` · $${product.price.toFixed(2)} (checked ${product.price_checked_at.slice(0, 10)})`
                      : ' · Price unverified'}
                  </p>
                </div>
                {score && (
                  <span className="platform-pill confirmed">
                    {score.overall_score}/100 · pairs w/ {score.pairs_with_count}
                  </span>
                )}
              </div>
              {score && <p className="platform-muted">{score.rationale}</p>}
              <div className="platform-actions-row">
                <Button primary onClick={() => void handleTryWithCloset(product)}>Try with Closet</Button>
                <Button onClick={() => void handleWishlist(product)}>Add to Wishlist</Button>
                <Button onClick={() => void handlePurchased(product)}>Mark Purchased</Button>
                {product.product_url && (
                  <a href={product.product_url} target="_blank" rel="noopener noreferrer" className="button">
                    View listing ↗
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
