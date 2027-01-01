import { type BodyZone, type GarmentShape, classifyBodyZone, classifyGarmentShape, layoutStackedOutfit, ZONE_DEPTH_PX } from '../../platform/outfit-geometry';
import {
  type OutfitWidgetPayload,
  type WidgetLook,
  type WidgetPiece,
  type WidgetSlot,
  WIDGET_SLOTS,
} from '../../platform/outfit-widget-data';
import { type PreparedImage, preloadFrames, prepareGarmentImage } from './image-prep';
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
  let saveState: { kind: 'idle' | 'saving' | 'saved' | 'error'; message?: string } = { kind: 'idle' };
  let spin: SpinState = { angle: 0, velocity: 0, target: null };
  let interacted = false;
  let destroyed = false;
  let rafId = 0;
  let lastTick = 0;
  const prepared = new Map<string, PreparedImage>();
  const pieceViews = new Map<string, PieceView>();

  // Skeleton
  const root = el('div', { class: `ow-root${options.wide ? ' is-wide' : ''}${reduced ? ' is-reduced' : ''}` });
  const header = el('header', { class: 'ow-header' });
  const looksBar = el('div', { class: 'ow-looks', role: 'group', 'aria-label': 'Suggested looks' });
  const stage = el('div', { class: 'ow-stage', 'aria-label': 'Outfit preview. Drag to spin, tap a piece to swap it.' });
  const floor = el('div', { class: 'ow-floor', 'aria-hidden': 'true' });
  const figure = el('div', { class: 'ow-figure' });
  const readout = el('div', { class: 'ow-readout', 'aria-live': 'polite' });
  const facePill = el('span', { class: 'ow-pill', text: 'Front' });
  const estimatePill = el('span', { class: 'ow-pill is-estimate', text: 'Back estimated', hidden: true });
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
  stage.append(floor, figure, readout, flipBtn, hint, scrub);

  const piecesBar = el('div', { class: 'ow-pieces', role: 'group', 'aria-label': 'Pieces in this outfit' });
  const side = el('div', { class: 'ow-side' });
  const trayHost = el('div');
  const saveBar = el('div', { class: 'ow-savebar' });
  side.append(trayHost, saveBar);
  root.append(header, looksBar, stage, piecesBar, side);
  host.replaceChildren(root);

  const look = () => payload.looks[Math.min(lookIndex, payload.looks.length - 1)];
  const pieceById = (id: string) => payload.pieces[id];
  const activePieces = () => activeIds.map(pieceById).filter((p): p is WidgetPiece => Boolean(p));

  const imageFor = (url: string | null): PreparedImage | null => (url ? prepared.get(url) ?? null : null);
  const ensurePrepared = (urls: (string | null)[]) => {
    const missing = urls.filter((u): u is string => Boolean(u) && !prepared.has(u!));
    if (!missing.length) return;
    void Promise.all(
      missing.map(url =>
        prepareGarmentImage(url)
          .then(result => prepared.set(url, result))
          .catch(() => prepared.set(url, { src: url, aspect: null, processed: false, knockedOut: false })),
      ),
    ).then(() => {
      if (destroyed) return;
      renderFigure();
      renderPiecesBar();
      if (traySlot) renderTray();
    });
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
    renderAll();
  }

  // ---------- Figure ----------
  function buildPlaceholder(piece: WidgetPiece, shape: GarmentShape): HTMLElement {
    const { viewBox, d } = PLACEHOLDER_PATHS[shape];
    const wrap = el('div', { class: 'ow-placeholder' });
    wrap.innerHTML = `<svg viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="${d}" fill="${swatch(piece.color_primary)}" fill-opacity=".9" stroke="#e2ded5" stroke-width="1.5"/></svg>`;
    return wrap;
  }

  function faceContent(face: HTMLDivElement, image: PreparedImage | null, fallback: () => HTMLElement, alt: string, key: string) {
    const contentKey = image ? image.src : `placeholder:${key}`;
    if (face.dataset.contentKey === contentKey) return;
    face.dataset.contentKey = contentKey;
    face.replaceChildren();
    if (image) {
      face.append(el('img', { src: image.src, alt, draggable: 'false' }));
      if (image.processed) {
        const sheen = el('span', { class: 'ow-sheen', 'aria-hidden': 'true' });
        sheen.style.setProperty('-webkit-mask-image', `url("${image.src}")`);
        sheen.style.setProperty('mask-image', `url("${image.src}")`);
        face.append(sheen);
      }
    } else {
      face.append(fallback());
    }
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
    const seen = new Set<string>();
    const zoneCounts = new Map<BodyZone, number>();

    for (const placement of layout.placements) {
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
        if (frames) {
          billboard = el('img', { src: frames[0], alt: piece.name, draggable: 'false' });
          front.classList.add('ow-billboard');
          front.style.backfaceVisibility = 'visible';
          front.append(billboard);
          void preloadFrames(frames);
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
        view = { id: piece.id, root: node, front, back, billboard, frames, depth, lastFrame: -1 };
        pieceViews.set(piece.id, view);
      }
      view.depth = depth;
      const { rect } = placement;
      Object.assign(view.root.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
      view.root.setAttribute('aria-label', `${SLOT_LABELS[piece.slot].title}: ${piece.name}. Swap`);
      view.root.classList.toggle('is-selected', trayTargetId === piece.id);
      const alignClass = placement.zone === 'bottom' || placement.zone === 'footwear' ? 'is-bottom' : placement.zone === 'accessory' ? '' : 'is-top';

      if (!view.frames) {
        const frontImage = imageFor(piece.front);
        const backUrl = piece.back;
        const backImage = backUrl ? imageFor(backUrl) : frontImage;
        view.front.className = `ow-face ow-front ${alignClass}`;
        view.front.style.transform = `translateZ(${depth}px)`;
        faceContent(view.front, frontImage, () => buildPlaceholder(piece, placement.shape), piece.name, `${placement.shape}:${piece.color_primary}`);
        if (view.back) {
          view.back.className = `ow-face ow-back ${alignClass}${backUrl ? '' : ' is-mirrored'}`;
          view.back.style.transform = `rotateY(180deg) translateZ(${depth}px)`;
          faceContent(view.back, backImage, () => buildPlaceholder(piece, placement.shape), `${piece.name} (back)`, `${placement.shape}:${piece.color_primary}`);
        }
      } else {
        view.front.className = `ow-face ow-front ow-billboard ${alignClass}`;
      }

      if (enteringId === piece.id) {
        const node = view.root;
        node.classList.remove('is-enter');
        void node.offsetWidth;
        node.classList.add('is-enter');
        window.setTimeout(() => node.classList.remove('is-enter'), 480);
      }
    }
    enteringId = null;
    for (const [id, view] of pieceViews) {
      if (!seen.has(id)) {
        view.root.remove();
        pieceViews.delete(id);
      }
    }
    ensurePrepared(pieces.flatMap(p => [p.front, p.back]));
    applySpin();
  }

  // ---------- Spin ----------
  function applySpin() {
    const { angle } = spin;
    const back = isBackFacing(angle);
    const signed = signedAngle(angle);
    if (!reduced) {
      figure.style.transform = `rotateY(${angle}deg)`;
      root.style.setProperty('--ow-shade', sideShade(angle).toFixed(3));
      root.style.setProperty('--ow-sheen', `${sheenPosition(angle).toFixed(1)}%`);
      root.style.setProperty('--ow-sheen-o', (0.12 + 0.55 * Math.abs(Math.sin((angle * Math.PI) / 180))).toFixed(3));
      floor.style.setProperty('--ow-floor', (0.62 + 0.38 * Math.abs(Math.cos((angle * Math.PI) / 180))).toFixed(3));
      for (const view of pieceViews.values()) {
        if (!view.frames || !view.billboard) continue;
        // Billboard faces the viewer; the captured frame supplies the turn.
        view.front.style.transform = `translateZ(${view.depth}px) rotateY(${-angle}deg)`;
        const index = frameIndexForAngle(angle, view.frames.length);
        if (index !== view.lastFrame) {
          view.lastFrame = index;
          view.billboard.src = view.frames[index];
        }
      }
    } else {
      root.classList.toggle('show-back', back);
    }
    const mirroredVisible = back && activePieces().some(p => !p.back && !(p.frames && !reduced));
    estimatePill.hidden = !mirroredVisible;
    const label = Math.abs(signed) < 8 ? 'Front' : Math.abs(signed) > 172 ? 'Back' : `${Math.round(Math.abs(signed))}° ${signed > 0 ? 'right' : 'left'}`;
    if (facePill.textContent !== label) facePill.textContent = label;
    const pct = ((signed + 180) / 360) * 100;
    thumb.style.left = `${pct}%`;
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
    const result = stepSpin(spin, dt);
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
        if (current.pieceId) {
          openTrayFor(current.pieceId);
          if (!reduced && spin.angle !== nearestDetent(spin.angle)) {
            spin = { angle: spin.angle, velocity: 0, target: releaseTarget(spin.angle, 0) };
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
    spin = { angle: spin.angle, velocity, target: releaseTarget(spin.angle, velocity) };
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
    const step = event.shiftKey ? 45 : 15;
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
  function thumbFor(piece: WidgetPiece): HTMLElement {
    const image = imageFor(piece.front);
    const src = image?.src ?? piece.front;
    return el('span', { class: 'ow-chip-thumb', 'aria-hidden': 'true' }, [
      src ? el('img', { src, alt: '', loading: 'lazy' }) : el('span', { class: 'ow-swatch', style: `background:${swatch(piece.color_primary)}` }),
    ]);
  }

  function renderPiecesBar() {
    const present = new Set(activePieces().map(p => p.slot));
    const chips: HTMLElement[] = activePieces().map(piece => {
      const btn = el('button', { type: 'button', class: 'ow-piece-chip', 'aria-pressed': String(trayTargetId === piece.id), 'aria-label': `Swap ${SLOT_LABELS[piece.slot].title}: ${piece.name}` }, [
        thumbFor(piece),
        el('span', { class: 'ow-chip-copy' }, [
          el('span', { class: 'ow-chip-slot', text: SLOT_LABELS[piece.slot].short }),
          el('span', { class: 'ow-chip-name', text: piece.name }),
        ]),
      ]);
      btn.addEventListener('click', () => openTrayFor(piece.id));
      return btn;
    });
    for (const slot of WIDGET_SLOTS) {
      if (present.has(slot) || !(payload.alternatives[slot]?.length)) continue;
      const btn = el('button', { type: 'button', class: 'ow-piece-chip is-add', 'aria-pressed': String(traySlot === slot && !trayTargetId) }, [SLOT_LABELS[slot].add]);
      btn.addEventListener('click', () => openTrayForSlot(slot));
      chips.push(btn);
    }
    piecesBar.replaceChildren(...chips);
  }

  // ---------- Tray ----------
  function openTrayFor(id: string) {
    const piece = pieceById(id);
    if (!piece) return;
    markInteracted();
    traySlot = piece.slot;
    trayTargetId = id;
    renderTray();
    renderPiecesBar();
    renderFigure();
  }

  function openTrayForSlot(slot: WidgetSlot) {
    traySlot = slot;
    trayTargetId = null;
    renderTray();
    renderPiecesBar();
    renderFigure();
  }

  function closeTray() {
    traySlot = null;
    trayTargetId = null;
    renderTray();
    renderPiecesBar();
    renderFigure();
  }

  function swapIn(candidateId: string) {
    if (!traySlot) return;
    const next = activeIds.filter(id => id !== candidateId);
    const targetIndex = trayTargetId ? next.indexOf(trayTargetId) : -1;
    if (targetIndex >= 0) next[targetIndex] = candidateId;
    else next.push(candidateId);
    activeIds = next;
    trayTargetId = candidateId;
    enteringId = candidateId;
    saveState = { kind: 'idle' };
    renderAll();
  }

  function removeTarget() {
    if (!trayTargetId) return;
    activeIds = activeIds.filter(id => id !== trayTargetId);
    saveState = { kind: 'idle' };
    traySlot = null;
    trayTargetId = null;
    renderAll();
  }

  function renderTray() {
    if (!traySlot) {
      trayHost.replaceChildren();
      return;
    }
    const slot = traySlot;
    const ids = payload.alternatives[slot] ?? [];
    ensurePrepared(ids.map(id => pieceById(id)?.front ?? null));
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
    for (const id of ids) {
      const piece = pieceById(id);
      if (!piece) continue;
      const active = activeIds.includes(id);
      const image = imageFor(piece.front);
      const src = image?.src ?? piece.front;
      const meta = [piece.brand, piece.color_primary.replace(/_/g, ' ')].filter(Boolean).join(' · ');
      const card = el('button', { type: 'button', role: 'listitem', class: 'ow-card', 'aria-pressed': String(active), 'data-candidate-id': id }, [
        el('span', { class: 'ow-card-thumb', 'aria-hidden': 'true' }, [
          src ? el('img', { src, alt: '', loading: 'lazy' }) : el('span', { class: 'ow-swatch', style: `background:${swatch(piece.color_primary)}` }),
        ]),
        el('span', { class: 'ow-badges' }, [
          active ? el('span', { class: 'ow-badge is-on', text: 'Wearing' }) : null,
          piece.weather_fit ? el('span', { class: 'ow-badge is-fit', text: piece.weather_fit_label || 'Weather fit' }) : null,
        ]),
        el('span', { class: 'ow-card-name', text: piece.name }),
        meta ? el('span', { class: 'ow-card-meta', text: meta }) : null,
      ]);
      card.addEventListener('click', () => swapIn(id));
      list.append(card);
    }
    trayHost.replaceChildren(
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
    renderTray();
    renderSaveBar();
  }

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => renderFigure()) : null;
  resizeObserver?.observe(stage);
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

  return {
    update(next) {
      payload = next;
      lookIndex = Math.min(lookIndex, Math.max(0, next.looks.length - 1));
      activeIds = [...look().item_ids];
      traySlot = null;
      trayTargetId = null;
      saveState = { kind: 'idle' };
      renderAll();
    },
    getItemIds: () => [...activeIds],
    destroy() {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      mq?.removeEventListener?.('change', onMotionChange);
      host.replaceChildren();
    },
  };
}
