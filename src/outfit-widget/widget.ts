import { type BodyZone, type GarmentShape, classifyBodyZone, classifyGarmentShape, layoutStackedOutfit, ZONE_DEPTH_PX, ZONE_Z_ORDER } from '../../platform/outfit-geometry';
import {
  type OutfitWidgetPayload,
  type WidgetLook,
  type WidgetPiece,
  type WidgetSlot,
  WIDGET_SLOTS,
} from '../../platform/outfit-widget-data';
import { type PreparedImage, decodeDisplaySrc, isDisplaySrcDecoded, preloadFrames, preloadGarmentUrls, prepareAndDecode, prepareGarmentImage } from './image-prep';
import {
  type SpinState,
  clampVelocity,
  frameIndexForAngle,
  isBackFacing,
  nearestDetent,
  releaseTarget,
  sheenPosition,
  sideShade,
  signedAngle,
  stepSpin,
} from './spin-physics';
import { injectOutfitWidgetStyles } from './styles';

export interface OutfitWidgetSaveResult {
  ok: boolean;
  message: string;
}

export interface OutfitWidgetOptions {
  payload: OutfitWidgetPayload;
  onSave?: (selection: { item_ids: string[]; title: string; look: WidgetLook }) => Promise<OutfitWidgetSaveResult>;
  /** Visible banner, e.g. for simulated demo saves. */
  notice?: string;
  /** Renders an "Open in DayWear" action for the active look's open_url. */
  onOpenLink?: (url: string) => void;
  /** Two-column layout on wide screens (web page). */
  wide?: boolean;
  /** Overrides prefers-reduced-motion detection. */
  reducedMotion?: boolean;
}

export interface OutfitWidgetHandle {
  update(payload: OutfitWidgetPayload): void;
  getItemIds(): string[];
  destroy(): void;
}

const SLOT_LABELS: Record<WidgetSlot, { short: string; title: string; optional: boolean; add: string }> = {
  headwear: { short: 'HAT', title: 'Headwear', optional: true, add: '+ Hat' },
  top: { short: 'TOP', title: 'Top', optional: false, add: '+ Top' },
  layer: { short: 'LAYER', title: 'Layer', optional: true, add: '+ Layer' },
  bottom: { short: 'BOTTOM', title: 'Bottom', optional: false, add: '+ Bottom' },
  footwear: { short: 'SHOES', title: 'Footwear', optional: false, add: '+ Shoes' },
  accessory: { short: 'ACCESSORY', title: 'Accessory', optional: true, add: '+ Accessory' },
};

const SWATCH_HEX: Record<string, string> = {
  black: '#1f2023', charcoal: '#3a3d42', gray: '#8a8e94', grey: '#8a8e94', white: '#f4f3ee', cream: '#e8e0cf',
  beige: '#d6c6ac', khaki: '#b8a586', tan: '#c8a97e', brown: '#6b4c37', navy: '#1e2c44', indigo: '#243454',
  blue: '#3b6496', light_blue: '#8fb3d4', olive: '#5b6344', green: '#3f6b4a', burgundy: '#662432', maroon: '#68212b',
  red: '#a32828', mauve: '#9f838b', clear: '#d4dce3',
};

const swatch = (color: string) => SWATCH_HEX[color.toLowerCase().replace(/\s+/g, '_')] ?? '#8a857c';

const PLACEHOLDER_PATHS: Record<GarmentShape, { viewBox: string; d: string }> = {
  tee: { viewBox: '0 0 110 100', d: 'M38 2q17 10 34 0l36 16-12 26-14-6v60H28V38l-14 6L2 18z' },
  shirt: { viewBox: '0 0 88 100', d: 'M30 2q14 8 28 0l28 14-8 80-10 2-4-54v52H24V44l-4 54-10-2-8-80z' },
  knit: { viewBox: '0 0 114 100', d: 'M40 2q17 10 34 0l38 18-6 72-14 2-6-48v52H32V46l-6 48-14-2-6-72z' },
  hoodie: { viewBox: '0 0 112 100', d: 'M40 6q16-12 32 0l38 16-6 70-14 2-6-46v50H30V46l-6 46-14-2-6-70z' },
  jacket: { viewBox: '0 0 112 112', d: 'M38 2q18 10 36 0l36 18-6 80-14 2-6-52v60H28V50l-6 52-14-2-6-80z' },
  coat: { viewBox: '0 0 82 114', d: 'M28 2q13 8 26 0l26 16-6 90-10 2-4-60v64H22V50l-4 58-10-2-6-90z' },
  trousers: { viewBox: '0 0 54 100', d: 'M4 0h46l4 100H32L27 30l-5 70H0z' },
  shorts: { viewBox: '0 0 115 100', d: 'M8 0h99l8 96H66L57 38l-9 58H0z' },
  skirt: { viewBox: '0 0 90 100', d: 'M18 0h54l18 100H0z' },
  headwear: { viewBox: '0 0 140 100', d: 'M20 80a50 50 0 0 1 100 0h14v16H6V80z' },
  footwear: { viewBox: '0 0 180 100', d: 'M4 40q0-30 30-30h20q10 30 30 40h4q0-40 30-40h20q10 30 38 40 6 30-6 40H4z' },
  accessory: { viewBox: '0 0 100 100', d: 'M50 8a42 42 0 1 1 0 84a42 42 0 1 1 0-84z' },
};

const reducedMotionQuery = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | undefined> = {},
  children: (Node | string | null | undefined | false)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function zoneForPiece(piece: WidgetPiece): BodyZone {
  const slot = piece.slot === 'top' ? 'base' : piece.slot;
  return classifyBodyZone({ name: piece.name, subtype: piece.subtype, category: piece.category, slot });
}

interface PieceView {
  id: string;
  root: HTMLDivElement;
  front: HTMLDivElement;
  back: HTMLDivElement | null;
  billboard: HTMLImageElement | null;
  billboardPrev: HTMLImageElement | null;
  frames: string[] | null;
  depth: number;
  lastFrame: number;
}

export function mountOutfitWidget(host: HTMLElement, options: OutfitWidgetOptions): OutfitWidgetHandle {
  injectOutfitWidgetStyles(host.ownerDocument);
  const mq = reducedMotionQuery();
  let reduced = options.reducedMotion ?? Boolean(mq?.matches);

  let payload = options.payload;
  let lookIndex = 0;
  let activeIds: string[] = [];
  let traySlot: WidgetSlot | null = null;
  let trayTargetId: string | null = null;
  let enteringId: string | null = null;
  let exitingId: string | null = null;
  let exitTimer = 0;
  let saveState: { kind: 'idle' | 'saving' | 'saved' | 'error'; message?: string } = { kind: 'idle' };
  let spin: SpinState = { angle: 0, velocity: 0, target: null };
  let interacted = false;
  let destroyed = false;
  let preparedOnce = false;
  let rafId = 0;
  let lastTick = 0;
  let trayCloseTimer = 0;
  const prepared = new Map<string, PreparedImage>();
  const pieceViews = new Map<string, PieceView>();
  const decodedFrames = new Set<string>();

  // Skeleton
  const root = el('div', { class: `ow-root is-preparing${options.wide ? ' is-wide' : ''}${reduced ? ' is-reduced' : ''}` });
  const header = el('header', { class: 'ow-header' });
  const looksBar = el('div', { class: 'ow-looks', role: 'group', 'aria-label': 'Suggested looks' });
  const stage = el('div', { class: 'ow-stage', 'aria-label': 'Outfit preview. Drag to spin, tap a piece to swap it.' });
  const floor = el('div', { class: 'ow-floor', 'aria-hidden': 'true' });
  const figure = el('div', { class: 'ow-figure' });
  const skeleton = el('div', { class: 'ow-skeleton', 'aria-hidden': 'true' }, [
    el('div', { class: 'ow-skel-bone ow-skel-top' }),
    el('div', { class: 'ow-skel-bone ow-skel-bottom' }),
  ]);
  const readout = el('div', { class: 'ow-readout', 'aria-live': 'polite' });
  const facePill = el('span', { class: 'ow-pill', text: 'Front' });
  const estimatePill = el('span', { class: 'ow-pill is-estimate', text: 'Back estimated' });
  readout.append(facePill, estimatePill);
  const flipBtn = el('button', { type: 'button', class: 'ow-flip', 'aria-label': 'Flip outfit to show the back' }, ['⟲ Flip']);
  const hint = el('div', { class: 'ow-hint', text: reduced ? 'Tap a piece to swap · Flip to see the back' : 'Drag to spin · tap a piece to swap' });

  const scrub = el('div', {
    class: 'ow-scrub',
    role: 'slider',
    tabindex: 0,
    'aria-label': 'Rotate outfit',
    'aria-valuemin': -180,
    'aria-valuemax': 180,
    'aria-valuenow': 0,
    'aria-valuetext': 'Front',
  });
  const scrubTrack = el('div', { class: 'ow-scrub-track' });
  const thumb = el('div', { class: 'ow-scrub-thumb', 'aria-hidden': 'true' });
  for (const [pos, label, cls] of [
    [0, 'Back', 'is-start'],
    [50, 'Front', ''],
    [100, 'Back', 'is-end'],
  ] as const) {
    scrubTrack.append(el('span', { class: 'ow-tick', style: `left:${pos}%` }), el('span', { class: `ow-tick-label ${cls}`, style: `left:${pos}%`, text: label }));
  }
  scrubTrack.append(thumb);
  scrub.append(scrubTrack);
  stage.append(floor, figure, skeleton, readout, flipBtn, hint, scrub);

  const piecesBar = el('div', { class: 'ow-pieces', role: 'group', 'aria-label': 'Pieces in this outfit' });
  const side = el('div', { class: 'ow-side' });
  const trayHost = el('div', { class: 'ow-tray-host' });
  const trayClip = el('div', { class: 'ow-tray-clip' });
  trayHost.append(trayClip);
  const saveBar = el('div', { class: 'ow-savebar' });
  side.append(trayHost, saveBar);
  root.append(header, looksBar, stage, piecesBar, side);
  host.replaceChildren(root);

  const look = () => payload.looks[Math.min(lookIndex, payload.looks.length - 1)];
  const pieceById = (id: string) => payload.pieces[id];
  const activePieces = () => activeIds.map(pieceById).filter((p): p is WidgetPiece => Boolean(p));

  const imageFor = (url: string | null): PreparedImage | null => (url ? prepared.get(url) ?? null : null);

  const turntableFrameCount = (): number => {
    if (reduced) return 0;
    const pieces = activePieces();
    if (!pieces.length) return 0;
    const counts = pieces.map(p => p.frames?.length ?? 0);
    return counts.every(c => c >= 6) ? Math.min(...counts) : 0;
  };
  const activeDetentStep = (): number => {
    const count = turntableFrameCount();
    return count >= 6 ? 360 / count : 180;
  };

  const rememberPrepared = async (urls: (string | null)[]) => {
    const missing = urls.filter((u): u is string => Boolean(u) && !prepared.has(u!));
    if (!missing.length) return;
    await Promise.all(
      missing.map(url =>
        prepareGarmentImage(url)
          .then(result => prepared.set(url, result))
          .catch(() => prepared.set(url, { src: url, aspect: null, processed: false, knockedOut: false })),
      ),
    );
  };

  const idle = (task: () => void) => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') ric(task, { timeout: 900 });
    else window.setTimeout(task, 32);
  };

  const warmLooks = () => {
    const frontUrls = activePieces().map(p => p.front);
    const backUrls = activePieces().flatMap(p => [p.back, ...(p.frames ?? [])]);
    const laterUrls = [
      ...Object.values(payload.alternatives).flatMap(ids => ids.map(id => pieceById(id)?.front ?? null)),
      ...payload.looks.flatMap(entry => entry.item_ids.flatMap(id => {
        const piece = pieceById(id);
        return piece ? [piece.front, piece.back] : [];
      })),
    ];
    preloadGarmentUrls(frontUrls);
    // Reveal as soon as the front faces of the current outfit are decoded.
    // Backs, frames, and tray alternatives wait until after that first paint.
    void rememberPrepared(frontUrls).then(() => {
      if (destroyed) return;
      preparedOnce = true;
      renderFigure();
      renderPiecesBar();
      if (traySlot) renderTray(false);
      revealWhenFacesReady();
      idle(() => {
        if (destroyed) return;
        void rememberPrepared(backUrls).then(() => {
          if (destroyed) return;
          renderFigure();
        });
        void rememberPrepared(laterUrls).then(() => {
          if (destroyed) return;
          refreshPieceThumbs();
          if (traySlot) renderTray(false);
        });
        const frames = activePieces().flatMap(p => p.frames ?? []);
        if (frames.length) void preloadFrames(frames).then(() => frames.forEach(url => decodedFrames.add(url)));
      });
    });
  };

  const syncSaveBarHeight = () => {
    root.style.setProperty('--ow-savebar-h', `${Math.ceil(saveBar.getBoundingClientRect().height) || 76}px`);
  };

  // ---------- Header & looks ----------
  function renderHeader() {
    const chips = [payload.weather_label, payload.place, payload.occasion, `${activeIds.length} ${activeIds.length === 1 ? 'piece' : 'pieces'}`]
      .filter(Boolean)
      .map(text => el('span', { class: 'ow-chip', text: String(text) }));
    header.replaceChildren(
      el('span', { class: 'ow-eyebrow', text: 'DAYWEAR · YOUR FIT' }),
      el('h1', { class: 'ow-title', text: look().title || payload.title }),
      el('div', { class: 'ow-chips' }, chips),
      ...(options.notice ? [el('div', { class: 'ow-notice', role: 'note', text: options.notice })] : []),
    );
  }

  function renderLooks() {
    looksBar.hidden = payload.looks.length < 2;
    looksBar.replaceChildren(
      ...payload.looks.map((entry, i) => {
        const btn = el('button', { type: 'button', class: 'ow-look', 'aria-pressed': String(i === lookIndex), title: entry.title }, [entry.title || `Look ${i + 1}`]);
        btn.addEventListener('click', () => selectLook(i));
        return btn;
      }),
    );
  }

  function selectLook(index: number) {
    lookIndex = Math.max(0, Math.min(index, payload.looks.length - 1));
    activeIds = [...look().item_ids];
    traySlot = null;
    trayTargetId = null;
    saveState = { kind: 'idle' };
    const urls = activePieces().flatMap(p => [p.front, p.back]);
    if (!urls.every(url => !url || prepared.has(url))) {
      preparedOnce = false;
      root.classList.add('is-preparing');
      root.classList.remove('is-revealed');
    }
    renderAll();
    warmLooks();
  }

  // ---------- Figure ----------
  function buildPlaceholder(piece: WidgetPiece, shape: GarmentShape): HTMLElement {
    const { viewBox, d } = PLACEHOLDER_PATHS[shape];
    const wrap = el('div', { class: 'ow-placeholder' });
    wrap.innerHTML = `<svg viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="${d}" fill="${swatch(piece.color_primary)}" fill-opacity=".9" stroke="#e2ded5" stroke-width="1.5"/></svg>`;
    return wrap;
  }

  function paintFace(face: HTMLDivElement, image: PreparedImage | null, fallback: () => HTMLElement, alt: string, key: string, crossfade: boolean) {
    const contentKey = image ? image.src : `placeholder:${key}`;
    if (face.dataset.contentKey === contentKey) return;
    const previous = face.dataset.contentKey;
    face.dataset.contentKey = contentKey;
    const sheenMask = (src: string) => {
      let sheen = face.querySelector<HTMLElement>('.ow-sheen');
      if (!sheen) {
        sheen = el('span', { class: 'ow-sheen', 'aria-hidden': 'true' });
        face.append(sheen);
      }
      sheen.style.setProperty('-webkit-mask-image', `url("${src}")`);
      sheen.style.setProperty('mask-image', `url("${src}")`);
    };
    if (!image) {
      face.replaceChildren(fallback());
      revealWhenFacesReady();
      return;
    }
    const current = face.querySelector<HTMLImageElement>('img.is-ready, img:not(.is-outgoing):not(.is-incoming)');
    const next = el('img', { src: image.src, alt, draggable: 'false', class: 'is-incoming' });
    const commit = () => {
      if (face.dataset.contentKey !== contentKey) {
        next.remove();
        return;
      }
      if (current && current !== next && crossfade && previous) {
        current.classList.add('is-outgoing');
        current.classList.remove('is-ready');
        next.classList.remove('is-incoming');
        next.classList.add('is-ready');
        window.setTimeout(() => current.remove(), reduced ? 0 : 260);
      } else {
        face.querySelectorAll('img, .ow-placeholder').forEach(node => {
          if (node !== next) node.remove();
        });
        next.classList.remove('is-incoming');
        next.classList.add('is-ready');
      }
      if (image.processed) sheenMask(image.src);
      else face.querySelector('.ow-sheen')?.remove();
      revealWhenFacesReady();
    };
    face.append(next);
    if (isDisplaySrcDecoded(image.src)) commit();
    else if (next.decode) void next.decode().then(commit).catch(commit);
    else commit();
  }

  function revealWhenFacesReady() {
    if (!preparedOnce) return;
    const faces = [...figure.querySelectorAll<HTMLElement>('.ow-face.ow-front')];
    const finishReveal = () => {
      root.classList.remove('is-preparing');
      root.classList.add('is-revealed');
      window.setTimeout(() => root.classList.remove('is-revealed'), reduced ? 0 : 440);
    };
    if (!faces.length) {
      finishReveal();
      return;
    }
    const waiting = faces.some(face => face.querySelector('img.is-incoming') && !face.querySelector('img.is-ready'));
    if (!waiting) finishReveal();
  }

  function renderFigure() {
    const pieces = activePieces();
    const width = stage.clientWidth || 360;
    const height = stage.clientHeight || 450;
    // Leave room for the readout on top and the scrub bar along the bottom.
    const box = { x: width * 0.08, y: 52, w: width * 0.84, h: Math.max(120, height - 52 - 76) };
    const inputs = pieces.map(piece => {
      const zone = zoneForPiece(piece);
      const shape = classifyGarmentShape({ name: piece.name, subtype: piece.subtype, category: piece.category }, zone);
      return { zone, shape, aspect: imageFor(piece.front)?.aspect ?? null };
    });
    const layout = layoutStackedOutfit(inputs, box, { upperSpread: 0, legGapScale: 0.55 });
    const isTurntable = turntableFrameCount() >= 6;
    root.classList.toggle('is-turntable', isTurntable);
    const placements = layout.placements.map(placement => ({ ...placement, rect: { ...placement.rect } }));
    if (isTurntable) {
      const top = placements.find(p => p.zone === 'base') ?? placements.find(p => p.zone === 'mid' || p.zone === 'outer');
      const bottom = placements.find(p => p.zone === 'bottom');
      const shoes = placements.filter(p => p.zone === 'footwear');
      if (top && bottom) {
        const overlap = Math.max(12, Math.round(top.rect.h * 0.14));
        const desired = top.rect.y + top.rect.h - overlap;
        const dy = desired - bottom.rect.y;
        bottom.rect.y += dy;
        for (const shoe of shoes) shoe.rect.y += dy;
      }
    }
    const seen = new Set<string>();
    const zoneCounts = new Map<BodyZone, number>();

    for (const placement of placements) {
      const piece = pieces[placement.index];
      seen.add(piece.id);
      const n = zoneCounts.get(placement.zone) ?? 0;
      zoneCounts.set(placement.zone, n + 1);
      const depth = ZONE_DEPTH_PX[placement.zone] + n * 1.5;
      let view = pieceViews.get(piece.id);
      const frames = !reduced && piece.frames ? piece.frames : null;
      if (!view || Boolean(view.frames) !== Boolean(frames)) {
        view?.root.remove();
        const node = el('div', { class: 'ow-piece', role: 'button', tabindex: 0, 'data-piece-id': piece.id });
        const front = el('div', { class: 'ow-face ow-front' });
        const back = frames ? null : el('div', { class: 'ow-face ow-back' });
        let billboard: HTMLImageElement | null = null;
        let billboardPrev: HTMLImageElement | null = null;
        if (frames) {
          billboard = el('img', { alt: piece.name, draggable: 'false', class: 'ow-frame-curr is-incoming' });
          billboardPrev = el('img', { alt: '', 'aria-hidden': 'true', draggable: 'false', class: 'ow-frame-prev', style: 'opacity:0' });
          front.classList.add('ow-billboard');
          front.style.backfaceVisibility = 'visible';
          front.append(billboard, billboardPrev);
          const firstUrl = frames[0];
          const markFirstReady = () => {
            if (!billboard) return;
            decodedFrames.add(firstUrl);
            billboard.src = firstUrl;
            billboard.classList.remove('is-incoming');
            billboard.classList.add('is-ready');
            revealWhenFacesReady();
          };
          if (decodedFrames.has(firstUrl) || isDisplaySrcDecoded(firstUrl)) {
            markFirstReady();
          } else {
            billboard.src = firstUrl;
            void decodeDisplaySrc(firstUrl).then(markFirstReady);
          }
          void preloadFrames(frames.slice(1)).then(() => frames.forEach(url => decodedFrames.add(url)));
        }
        node.append(front);
        if (back) node.append(back);
        node.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openTrayFor(piece.id);
          }
        });
        figure.append(node);
        view = { id: piece.id, root: node, front, back, billboard, billboardPrev, frames, depth, lastFrame: frames ? 0 : -1 };
        pieceViews.set(piece.id, view);
      }
      view.depth = depth;
      const { rect } = placement;
      Object.assign(view.root.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px`, zIndex: String(ZONE_Z_ORDER[placement.zone] + n) });
      view.root.setAttribute('aria-label', `${SLOT_LABELS[piece.slot].title}: ${piece.name}. Swap`);
      view.root.classList.remove('is-exit');
      view.root.classList.toggle('is-selected', trayTargetId === piece.id);
      const alignClass = placement.zone === 'bottom' || placement.zone === 'footwear' ? 'is-bottom' : placement.zone === 'accessory' ? '' : 'is-top';
      const swapping = enteringId === piece.id;

      if (!view.frames) {
        const frontImage = imageFor(piece.front);
        const backUrl = piece.back;
        const backImage = backUrl ? imageFor(backUrl) : frontImage;
        view.front.className = `ow-face ow-front ${alignClass}`;
        view.front.style.transform = `translateZ(${depth}px)`;
        if (frontImage || !piece.front || !view.front.querySelector('img')) {
          paintFace(view.front, frontImage, () => buildPlaceholder(piece, placement.shape), piece.name, `${placement.shape}:${piece.color_primary}`, swapping);
        }
        if (view.back) {
          const pendingBack = Boolean(backUrl) && !backImage;
          view.back.className = `ow-face ow-back ${alignClass}${backUrl && !pendingBack ? '' : ' is-mirrored'}`;
          view.back.style.transform = `rotateY(180deg) translateZ(${depth}px)`;
          const shownBack = backImage ?? (pendingBack ? frontImage : backImage);
          if (shownBack || !(backUrl ?? piece.front) || !view.back.querySelector('img')) {
            paintFace(view.back, shownBack, () => buildPlaceholder(piece, placement.shape), `${piece.name} (back)`, `${placement.shape}:${piece.color_primary}`, swapping);
          }
        }
      } else {
        view.front.className = `ow-face ow-front ow-billboard ${alignClass}`;
      }

      if (swapping) {
        const node = view.root;
        node.classList.remove('is-enter', 'is-exit');
        void node.offsetWidth;
        node.classList.add('is-enter');
        window.setTimeout(() => node.classList.remove('is-enter'), 480);
      }
    }
    enteringId = null;
    for (const [id, view] of pieceViews) {
      if (seen.has(id)) continue;
      if (id === exitingId) {
        view.root.classList.remove('is-enter');
        view.root.classList.add('is-exit');
        window.clearTimeout(exitTimer);
        exitTimer = window.setTimeout(() => {
          if (pieceViews.get(id) !== view) return;
          view.root.remove();
          pieceViews.delete(id);
          if (exitingId === id) exitingId = null;
        }, reduced ? 0 : 260);
        continue;
      }
      view.root.remove();
      pieceViews.delete(id);
    }
    applySpin();
  }

  // ---------- Spin ----------
  function applySpin() {
    const { angle } = spin;
    const back = isBackFacing(angle);
    const signed = signedAngle(angle);
    const isTurntable = turntableFrameCount() >= 6;
    if (!reduced && isTurntable) {
      figure.style.transform = '';
      floor.style.setProperty('--ow-floor', '0.92');
      for (const view of pieceViews.values()) {
        if (!view.frames || !view.billboard) continue;
        view.front.style.transform = '';
        const index = frameIndexForAngle(-angle, view.frames.length);
        if (index !== view.lastFrame) {
          const next = view.frames[index];
          const apply = () => {
            if (!view.billboard || view.frames?.[index] !== next) return;
            const prevSrc = view.billboard.getAttribute('src');
            if (view.billboardPrev && prevSrc && prevSrc !== next && view.lastFrame !== -1) {
              view.billboardPrev.style.transition = 'none';
              view.billboardPrev.src = prevSrc;
              view.billboardPrev.style.opacity = '1';
              view.billboard.src = next;
              void view.billboardPrev.offsetWidth;
              view.billboardPrev.style.transition = '';
              view.billboardPrev.style.opacity = '0';
            } else {
              view.billboard.src = next;
            }
            view.lastFrame = index;
          };
          if (decodedFrames.has(next)) apply();
          else void decodeDisplaySrc(next).then(() => {
            decodedFrames.add(next);
            if (frameIndexForAngle(-spin.angle, view.frames!.length) === index) apply();
          });
        }
      }
    } else if (!reduced) {
      figure.style.transform = `rotateY(${angle}deg)`;
      root.style.setProperty('--ow-shade', sideShade(angle).toFixed(3));
      root.style.setProperty('--ow-sheen', `${sheenPosition(angle).toFixed(1)}%`);
      root.style.setProperty('--ow-sheen-o', (0.12 + 0.55 * Math.abs(Math.sin((angle * Math.PI) / 180))).toFixed(3));
      floor.style.setProperty('--ow-floor', (0.62 + 0.38 * Math.abs(Math.cos((angle * Math.PI) / 180))).toFixed(3));
      for (const view of pieceViews.values()) {
        if (!view.frames || !view.billboard) continue;
        view.front.style.transform = `translateZ(${view.depth}px) rotateY(${-angle}deg)`;
        const index = frameIndexForAngle(-angle, view.frames.length);
        if (index !== view.lastFrame) {
          const next = view.frames[index];
          const apply = () => {
            if (!view.billboard || view.frames?.[index] !== next) return;
            view.lastFrame = index;
            view.billboard.src = next;
          };
          if (decodedFrames.has(next)) apply();
          else void decodeDisplaySrc(next).then(() => {
            decodedFrames.add(next);
            apply();
          });
        }
      }
    } else {
      root.classList.toggle('show-back', back);
    }
    const mirroredVisible = back && activePieces().some(p => !p.back && !(p.frames && !reduced));
    estimatePill.classList.toggle('is-visible', mirroredVisible);
    const label = Math.abs(signed) < 8 ? 'Front' : Math.abs(signed) > 172 ? 'Back' : `${Math.round(Math.abs(signed))}° ${signed > 0 ? 'right' : 'left'}`;
    if (facePill.textContent !== label) facePill.textContent = label;
    const pct = ((signed + 180) / 360) * 100;
    thumb.style.transform = `translateX(${(pct / 100) * scrubTrack.clientWidth}px)`;
    scrub.setAttribute('aria-valuenow', String(Math.round(signed)));
    scrub.setAttribute('aria-valuetext', label);
    flipBtn.setAttribute('aria-label', back ? 'Flip outfit to show the front' : 'Flip outfit to show the back');
  }

  function tick(now: number) {
    rafId = 0;
    if (destroyed) return;
    const dt = lastTick ? (now - lastTick) / 1000 : 1 / 60;
    lastTick = now;
    if (drag) {
      applySpin();
      return;
    }
    const result = stepSpin(spin, dt, activeDetentStep());
    spin = result.state;
    applySpin();
    if (!result.resting) rafId = requestAnimationFrame(tick);
    else lastTick = 0;
  }

  function kick() {
    if (!rafId && !destroyed) {
      lastTick = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function flip() {
    markInteracted();
    if (reduced) {
      spin = { angle: isBackFacing(spin.angle) ? 0 : 180, velocity: 0, target: null };
      applySpin();
      return;
    }
    const base = nearestDetent(spin.angle);
    spin = { angle: spin.angle, velocity: spin.velocity, target: base + (spin.velocity < 0 ? -180 : 180) };
    kick();
  }

  function markInteracted() {
    if (!interacted) {
      interacted = true;
      hint.classList.add('is-hidden');
    }
  }

  // Pointer handling (touch + mouse) on the stage and scrub bar.
  interface DragState {
    pointerId: number;
    source: 'stage' | 'scrub';
    startX: number;
    startY: number;
    startAngle: number;
    startTime: number;
    moved: boolean;
    pieceId: string | null;
    samples: { t: number; a: number }[];
  }
  let drag: DragState | null = null;

  const degPerPx = () => 360 / Math.max(240, stage.clientWidth * 1.15);

  function scrubAngleAt(clientX: number): number {
    const rect = scrubTrack.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return frac * 360 - 180;
  }

  function onPointerDown(event: PointerEvent, source: 'stage' | 'scrub') {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if (source === 'stage' && (event.target as Element).closest('.ow-flip, .ow-scrub')) return;
    const pieceEl = source === 'stage' ? (event.target as Element).closest<HTMLElement>('[data-piece-id]') : null;
    drag = {
      pointerId: event.pointerId,
      source,
      startX: event.clientX,
      startY: event.clientY,
      startAngle: spin.angle,
      startTime: performance.now(),
      moved: false,
      pieceId: pieceEl?.dataset.pieceId ?? null,
      samples: [{ t: performance.now(), a: spin.angle }],
    };
    spin = { ...spin, velocity: 0, target: null };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    if (source === 'scrub') {
      drag.moved = true;
      setAngleFromScrub(event.clientX);
    }
  }

  function setAngleFromScrub(clientX: number) {
    const mapped = scrubAngleAt(clientX);
    spin.angle += mapped - signedAngle(spin.angle);
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (drag.source === 'stage' && Math.abs(dy) > Math.abs(dx)) {
        drag = null; // vertical intent: let the page scroll
        return;
      }
      drag.moved = true;
      stage.classList.add('is-dragging');
      markInteracted();
    }
    if (reduced) return;
    if (drag.source === 'stage') spin.angle = drag.startAngle + dx * degPerPx();
    else setAngleFromScrub(event.clientX);
    const now = performance.now();
    drag.samples.push({ t: now, a: spin.angle });
    while (drag.samples.length > 2 && now - drag.samples[0].t > 90) drag.samples.shift();
    applySpin();
  }

  function onPointerUp(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    drag = null;
    stage.classList.remove('is-dragging');
    if (!current.moved) {
      if (current.source === 'stage') {
        const picked = current.pieceId;
        if (picked) {
          openTrayFor(picked);
          const step = activeDetentStep();
          if (!reduced && spin.angle !== nearestDetent(spin.angle, step)) {
            spin = { angle: spin.angle, velocity: 0, target: releaseTarget(spin.angle, 0, step) };
            kick();
          }
        } else flip();
      }
      return;
    }
    if (reduced) {
      if (current.source === 'scrub') {
        spin = { angle: Math.abs(scrubAngleAt(event.clientX)) > 90 ? 180 : 0, velocity: 0, target: null };
        applySpin();
      } else if (Math.abs(event.clientX - current.startX) > 40) flip();
      return;
    }
    const first = current.samples[0];
    const last = current.samples[current.samples.length - 1];
    const span = (last.t - first.t) / 1000;
    // The scrub bar positions the outfit directly, so only stage drags carry fling momentum.
    const velocity =
      current.source === 'stage' && span > 0.005 && performance.now() - last.t < 80
        ? clampVelocity((last.a - first.a) / span)
        : 0;
    spin = { angle: spin.angle, velocity, target: releaseTarget(spin.angle, velocity, activeDetentStep()) };
    kick();
  }

  const stageDown = (e: PointerEvent) => onPointerDown(e, 'stage');
  const scrubDown = (e: PointerEvent) => onPointerDown(e, 'scrub');
  stage.addEventListener('pointerdown', stageDown);
  scrub.addEventListener('pointerdown', scrubDown);
  for (const target of [stage, scrub]) {
    target.addEventListener('pointermove', onPointerMove);
    target.addEventListener('pointerup', onPointerUp);
    target.addEventListener('pointercancel', onPointerUp);
  }
  flipBtn.addEventListener('click', event => {
    event.stopPropagation();
    flip();
  });
  scrub.addEventListener('keydown', event => {
    const step = turntableFrameCount() >= 6 ? activeDetentStep() : (event.shiftKey ? 45 : 15);
    let target: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') target = spin.angle + step;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') target = spin.angle - step;
    else if (event.key === 'Home') target = Math.round(spin.angle / 360) * 360;
    else if (event.key === 'End') target = Math.round((spin.angle - 180) / 360) * 360 + 180;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      flip();
      return;
    }
    if (target === null) return;
    event.preventDefault();
    markInteracted();
    if (reduced) {
      spin = { angle: Math.abs(signedAngle(target)) > 90 ? 180 : 0, velocity: 0, target: null };
      applySpin();
      return;
    }
    spin = { ...spin, target };
    kick();
  });

  // ---------- Pieces bar ----------
  function decodedThumb(src: string | null, color: string): HTMLElement {
    if (!src) return el('span', { class: 'ow-swatch', style: `background:${swatch(color)}` });
    const img = el('img', { alt: '', decoding: 'async', class: isDisplaySrcDecoded(src) ? '' : 'is-pending' });
    const show = () => {
      img.src = src;
      img.classList.remove('is-pending');
    };
    if (isDisplaySrcDecoded(src)) show();
    else void decodeDisplaySrc(src).then(show).catch(show);
    return img;
  }

  function refreshChipThumb(btn: HTMLElement, piece: WidgetPiece) {
    const host = btn.querySelector<HTMLElement>('.ow-chip-thumb');
    if (!host) return;
    const image = imageFor(piece.front);
    const src = image?.src ?? piece.front;
    const img = host.querySelector('img');
    if (src && img?.getAttribute('src') === src) return;
    host.replaceChildren(decodedThumb(src, piece.color_primary));
  }

  function refreshPieceThumbs() {
    for (const piece of activePieces()) {
      const btn = piecesBar.querySelector<HTMLElement>(`[data-chip-slot="${piece.slot}"]`);
      if (btn) refreshChipThumb(btn, piece);
    }
  }

  function renderPiecesBar() {
    const present = new Set(activePieces().map(p => p.slot));
    const keep = new Set<HTMLElement>();
    for (const piece of activePieces()) {
      let btn = piecesBar.querySelector<HTMLButtonElement>(`[data-chip-slot="${piece.slot}"]`);
      if (!btn) {
        btn = el('button', { type: 'button', class: 'ow-piece-chip', 'data-chip-slot': piece.slot });
        btn.append(
          el('span', { class: 'ow-chip-thumb', 'aria-hidden': 'true' }),
          el('span', { class: 'ow-chip-copy' }, [
            el('span', { class: 'ow-chip-slot' }),
            el('span', { class: 'ow-chip-name' }),
          ]),
        );
        btn.addEventListener('click', () => {
          const id = btn?.dataset.pieceId;
          if (id) openTrayFor(id);
        });
      }
      btn.dataset.pieceId = piece.id;
      btn.classList.remove('is-add');
      btn.setAttribute('aria-pressed', String(trayTargetId === piece.id));
      btn.setAttribute('aria-label', `Swap ${SLOT_LABELS[piece.slot].title}: ${piece.name}`);
      const slotEl = btn.querySelector('.ow-chip-slot');
      const nameEl = btn.querySelector('.ow-chip-name');
      if (slotEl) slotEl.textContent = SLOT_LABELS[piece.slot].short;
      if (nameEl) nameEl.textContent = piece.name;
      refreshChipThumb(btn, piece);
      keep.add(btn);
      piecesBar.append(btn);
    }
    for (const slot of WIDGET_SLOTS) {
      if (present.has(slot) || !(payload.alternatives[slot]?.length)) continue;
      let btn = piecesBar.querySelector<HTMLButtonElement>(`[data-add-slot="${slot}"]`);
      if (!btn) {
        btn = el('button', { type: 'button', class: 'ow-piece-chip is-add', 'data-add-slot': slot }, [SLOT_LABELS[slot].add]);
        btn.addEventListener('click', () => openTrayForSlot(slot));
      }
      btn.setAttribute('aria-pressed', String(traySlot === slot && !trayTargetId));
      keep.add(btn);
      piecesBar.append(btn);
    }
    for (const child of [...piecesBar.children]) {
      if (!keep.has(child as HTMLElement)) child.remove();
    }
  }

  // ---------- Tray ----------
  let trayAnim = 0;
  const animateTrayHeight = (from: number, to: number, duration: number, done?: () => void) => {
    cancelAnimationFrame(trayAnim);
    const started = performance.now();
    const ease = (t: number) => 1 - (1 - t) ** 3;
    const step = (now: number) => {
      const t = duration <= 0 ? 1 : Math.min(1, (now - started) / duration);
      trayHost.style.height = `${from + (to - from) * ease(t)}px`;
      if (t < 1) trayAnim = requestAnimationFrame(step);
      else done?.();
    };
    trayHost.style.height = `${from}px`;
    trayAnim = requestAnimationFrame(step);
  };

  function scrollTrayAboveSave() {
    const tray = trayHost.querySelector('.ow-tray');
    if (!tray || !trayHost.classList.contains('is-open')) return;
    const saveTop = saveBar.getBoundingClientRect().top;
    if (tray.getBoundingClientRect().bottom > saveTop - 8) {
      tray.scrollIntoView({ block: 'end', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    }
  }

  function revealTray() {
    window.clearTimeout(trayCloseTimer);
    const target = Math.max(trayClip.scrollHeight, trayClip.getBoundingClientRect().height);
    trayHost.classList.add('is-open');
    animateTrayHeight(trayHost.getBoundingClientRect().height, target, reduced ? 0 : 240, () => {
      if (!trayHost.classList.contains('is-open')) return;
      trayHost.style.height = 'auto';
      // Wait until the tray has its full height so choices sit above the sticky Save bar.
      requestAnimationFrame(scrollTrayAboveSave);
    });
  }

  function openTrayFor(id: string) {
    const piece = pieceById(id);
    if (!piece) return;
    markInteracted();
    traySlot = piece.slot;
    trayTargetId = id;
    renderTray(true);
    renderPiecesBar();
    renderFigure();
  }

  function openTrayForSlot(slot: WidgetSlot) {
    traySlot = slot;
    trayTargetId = null;
    renderTray(true);
    renderPiecesBar();
    renderFigure();
  }

  function closeTray() {
    traySlot = null;
    trayTargetId = null;
    const startHeight = trayHost.getBoundingClientRect().height;
    const startScroll = window.scrollY;
    trayHost.style.minHeight = '0px';
    trayHost.classList.remove('is-open');
    renderPiecesBar();
    renderFigure();
    window.clearTimeout(trayCloseTimer);
    const duration = reduced ? 0 : 240;
    const started = performance.now();
    animateTrayHeight(startHeight, 0, duration, () => {
      if (!traySlot) {
        trayHost.dataset.slot = '';
        trayClip.replaceChildren();
        trayHost.style.height = '';
      }
    });
    const followScroll = (now: number) => {
      if (traySlot) return;
      const collapsed = Math.max(0, startHeight - trayHost.getBoundingClientRect().height);
      const nextY = Math.max(0, startScroll - collapsed);
      if (Math.abs(window.scrollY - nextY) > 0.5) window.scrollTo(0, nextY);
      if (now - started < duration) requestAnimationFrame(followScroll);
    };
    if (duration) requestAnimationFrame(followScroll);
    else window.scrollTo(0, Math.max(0, startScroll - startHeight));
  }

  function swapIn(candidateId: string) {
    if (!traySlot) return;
    const next = activeIds.filter(id => id !== candidateId);
    const targetIndex = trayTargetId ? next.indexOf(trayTargetId) : -1;
    if (targetIndex >= 0) next[targetIndex] = candidateId;
    else next.push(candidateId);
    exitingId = trayTargetId && trayTargetId !== candidateId ? trayTargetId : null;
    activeIds = next;
    trayTargetId = candidateId;
    enteringId = candidateId;
    saveState = { kind: 'idle' };
    const incoming = pieceById(candidateId);
    if (incoming?.frames?.length) void preloadFrames(incoming.frames).then(() => incoming.frames!.forEach(u => decodedFrames.add(u)));
    void rememberPrepared([incoming?.front ?? null, incoming?.back ?? null]).then(() => {
      if (destroyed) return;
      renderHeader();
      renderFigure();
      renderPiecesBar();
      syncTraySelection();
      renderSaveBar();
      flySwapFromTray(candidateId);
    });
  }

  function flySwapFromTray(candidateId: string) {
    if (reduced) return;
    const card = trayHost.querySelector<HTMLElement>(`[data-candidate-id="${candidateId}"] .ow-card-thumb`);
    const piece = pieceViews.get(candidateId)?.root;
    if (!card || !piece) return;
    const from = card.getBoundingClientRect();
    const to = piece.getBoundingClientRect();
    if (from.width < 8 || to.width < 8) return;
    const ghost = card.cloneNode(true) as HTMLElement;
    ghost.className = 'ow-fly';
    Object.assign(ghost.style, {
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${from.width}px`,
      height: `${from.height}px`,
    });
    document.body.append(ghost);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const scale = Math.max(to.width / from.width, to.height / from.height);
    const motion = ghost.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 0.96 },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0 },
      ],
      { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' },
    );
    void motion.finished.finally(() => ghost.remove()).catch(() => ghost.remove());
  }

  function removeTarget() {
    if (!trayTargetId) return;
    activeIds = activeIds.filter(id => id !== trayTargetId);
    saveState = { kind: 'idle' };
    traySlot = null;
    trayTargetId = null;
    renderAll();
  }

  function syncTraySelection() {
    for (const card of trayHost.querySelectorAll<HTMLElement>('[data-candidate-id]')) {
      const id = card.dataset.candidateId!;
      const active = activeIds.includes(id);
      card.setAttribute('aria-pressed', String(active));
      const badges = card.querySelector('.ow-badges');
      if (!badges) continue;
      const existing = badges.querySelector('.ow-badge.is-on');
      if (active && !existing) badges.prepend(el('span', { class: 'ow-badge is-on', text: 'Wearing' }));
      if (!active && existing) existing.remove();
    }
  }

  function renderTray(animateOpen: boolean) {
    if (!traySlot) {
      closeTray();
      return;
    }
    const slot = traySlot;
    const ids = payload.alternatives[slot] ?? [];
    const alreadyPainted = trayHost.dataset.slot === slot && Boolean(trayClip.querySelector('.ow-tray'));
    if (alreadyPainted && !animateOpen) {
      refreshTrayImages();
      syncTraySelection();
    } else {
      paintTray(slot, ids, animateOpen);
    }
    void rememberPrepared(ids.map(id => pieceById(id)?.front ?? null)).then(() => {
      if (destroyed || traySlot !== slot) return;
      if (trayHost.dataset.slot === slot && trayClip.querySelector('.ow-tray')) {
        refreshTrayImages();
        syncTraySelection();
        return;
      }
      paintTray(slot, ids, animateOpen);
    });
  }

  function refreshTrayImages() {
    for (const card of trayHost.querySelectorAll<HTMLElement>('[data-candidate-id]')) {
      const piece = pieceById(card.dataset.candidateId!);
      const img = card.querySelector('img');
      const src = piece?.front ? imageFor(piece.front)?.src ?? piece.front : null;
      if (img && src && img.getAttribute('src') !== src) {
        const apply = () => {
          if (img.getAttribute('src') !== src) img.src = src;
        };
        void decodeDisplaySrc(src).then(apply).catch(apply);
      }
    }
  }

  function paintTray(slot: WidgetSlot, ids: string[], animateOpen: boolean) {
    const fitCount = ids.filter(id => pieceById(id)?.weather_fit).length;
    const subtitle = `${ids.length} in closet${fitCount ? ` · ${fitCount} weather fit` : ''}`;
    const actions = el('div', { class: 'ow-tray-actions' });
    if (trayTargetId && SLOT_LABELS[slot].optional) {
      const remove = el('button', { type: 'button', class: 'ow-btn is-danger' }, ['Remove']);
      remove.addEventListener('click', removeTarget);
      actions.append(remove);
    }
    const close = el('button', { type: 'button', class: 'ow-btn', 'aria-label': 'Close swap tray' }, ['Done']);
    close.addEventListener('click', closeTray);
    actions.append(close);

    const list = el('div', { class: 'ow-tray-list', role: 'list' });
    ids.forEach((id, index) => {
      const piece = pieceById(id);
      if (!piece) return;
      const active = activeIds.includes(id);
      const image = imageFor(piece.front);
      const src = image?.src ?? piece.front;
      const meta = [piece.brand, piece.color_primary.replace(/_/g, ' ')].filter(Boolean).join(' · ');
      const card = el('button', { type: 'button', role: 'listitem', class: 'ow-card', 'aria-pressed': String(active), 'data-candidate-id': id, style: `--ow-card-i:${index}` }, [
        el('span', { class: 'ow-card-thumb', 'aria-hidden': 'true' }, [decodedThumb(src, piece.color_primary)]),
        el('span', { class: 'ow-badges' }, [
          active ? el('span', { class: 'ow-badge is-on', text: 'Wearing' }) : null,
          piece.weather_fit ? el('span', { class: 'ow-badge is-fit', text: piece.weather_fit_label || 'Weather fit' }) : null,
        ]),
        el('span', { class: 'ow-card-name', text: piece.name }),
        meta ? el('span', { class: 'ow-card-meta', text: meta }) : null,
      ]);
      card.addEventListener('click', () => swapIn(id));
      list.append(card);
    });
    trayHost.dataset.slot = slot;
    trayClip.replaceChildren(
      el('section', { class: 'ow-tray', 'aria-label': `Swap ${SLOT_LABELS[slot].title.toLowerCase()}` }, [
        el('div', { class: 'ow-tray-head' }, [
          el('div', { class: 'ow-tray-title' }, [
            el('h3', { text: trayTargetId ? `Swap ${SLOT_LABELS[slot].title.toLowerCase()}` : `Add ${SLOT_LABELS[slot].title.toLowerCase()}` }),
            el('span', { text: `${subtitle} · ranked for the weather` }),
          ]),
          actions,
        ]),
        ids.length ? list : el('p', { class: 'ow-empty', text: `No ${SLOT_LABELS[slot].title.toLowerCase()} pieces available.` }),
      ]),
    );
    if (animateOpen || !trayHost.classList.contains('is-open')) revealTray();
  }

  // ---------- Save bar ----------
  const isModified = () => {
    const a = [...activeIds].sort();
    const b = [...look().item_ids].sort();
    return a.length !== b.length || a.some((id, i) => id !== b[i]);
  };

  function renderSaveBar() {
    const status = el('div', { class: `ow-status${saveState.kind === 'saved' ? ' is-saved' : saveState.kind === 'error' ? ' is-error' : ''}`, role: 'status', 'aria-live': 'polite' });
    if (saveState.kind === 'saved' || saveState.kind === 'error') status.textContent = saveState.message ?? '';
    else status.textContent = isModified() ? `Modified fit · ${activeIds.length} pieces` : `${activeIds.length} ${activeIds.length === 1 ? 'piece' : 'pieces'} ready`;
    const buttons = el('div', { class: 'ow-save-actions' });
    const openUrl = look().open_url;
    if (openUrl && options.onOpenLink) {
      const open = el('button', { type: 'button', class: 'ow-link' }, ['Open in DayWear']);
      open.addEventListener('click', () => options.onOpenLink?.(openUrl));
      buttons.append(open);
    }
    if (isModified()) {
      const reset = el('button', { type: 'button', class: 'ow-btn', disabled: saveState.kind === 'saving' }, ['Reset']);
      reset.addEventListener('click', () => selectLook(lookIndex));
      buttons.append(reset);
    }
    if (options.onSave) {
      const save = el('button', {
        type: 'button',
        class: `ow-btn is-primary${saveState.kind === 'saved' ? ' is-saved' : ''}`,
        disabled: saveState.kind === 'saving' || activeIds.length === 0,
      }, [saveState.kind === 'saving' ? 'Saving…' : saveState.kind === 'saved' ? 'Saved' : 'Save outfit']);
      save.addEventListener('click', () => void handleSave());
      buttons.append(save);
    }
    saveBar.replaceChildren(status, buttons);
    syncSaveBarHeight();
  }

  async function handleSave() {
    if (!options.onSave || saveState.kind === 'saving' || !activeIds.length) return;
    saveState = { kind: 'saving' };
    renderSaveBar();
    try {
      const result = await options.onSave({ item_ids: [...activeIds], title: look().title || payload.title, look: look() });
      saveState = result.ok ? { kind: 'saved', message: result.message } : { kind: 'error', message: result.message };
    } catch (err) {
      saveState = { kind: 'error', message: err instanceof Error ? err.message : 'Could not save outfit.' };
    }
    if (!destroyed) renderSaveBar();
  }

  function renderAll() {
    renderHeader();
    renderLooks();
    renderFigure();
    renderPiecesBar();
    if (traySlot) renderTray(false);
    else {
      trayHost.classList.remove('is-open');
      trayHost.style.height = '';
    }
    renderSaveBar();
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    renderFigure();
    applySpin();
    syncSaveBarHeight();
  }) : null;
  resizeObserver?.observe(stage);
  resizeObserver?.observe(saveBar);
  const onMotionChange = (event: MediaQueryListEvent) => {
    if (options.reducedMotion !== undefined) return;
    reduced = event.matches;
    root.classList.toggle('is-reduced', reduced);
    figure.style.transform = '';
    spin = { angle: isBackFacing(spin.angle) ? 180 : 0, velocity: 0, target: null };
    for (const view of pieceViews.values()) view.root.remove();
    pieceViews.clear();
    renderFigure();
  };
  mq?.addEventListener?.('change', onMotionChange);

  activeIds = [...look().item_ids];
  renderAll();
  warmLooks();
  void prepareAndDecode(activePieces().map(p => p.front));

  return {
    update(next) {
      if (next === payload) return;
      payload = next;
      lookIndex = Math.min(lookIndex, Math.max(0, next.looks.length - 1));
      activeIds = [...look().item_ids];
      traySlot = null;
      trayTargetId = null;
      saveState = { kind: 'idle' };
      const urls = activePieces().flatMap(p => [p.front, p.back]);
      const warm = urls.every(url => !url || prepared.has(url));
      if (!warm) {
        preparedOnce = false;
        root.classList.add('is-preparing');
        root.classList.remove('is-revealed');
      }
      renderAll();
      warmLooks();
    },
    getItemIds: () => [...activeIds],
    destroy() {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.clearTimeout(trayCloseTimer);
      cancelAnimationFrame(trayAnim);
      window.clearTimeout(exitTimer);
      resizeObserver?.disconnect();
      mq?.removeEventListener?.('change', onMotionChange);
      host.replaceChildren();
    },
  };
}
