/* ─────────────────────────────────────────────────────────────────────────
 * BLANK ARTIFACT — the shell every Beautiful UI component starts from.
 *
 * Communicates: nothing on its own. It carries the shared foundation
 *   (tokens, type scale, surface steps, concentric radii, shadows, motion,
 *   focus ring, keyframes, reduced-motion rules) plus the helpers every
 *   artifact imports, and a template component with an explicit state
 *   machine to copy when building a new primitive.
 * Use when: the user says "use the blank artifact", or before creating any
 *   component that has no matching artifact. Copy BlankArtifact, rename it,
 *   replace the state union with the real states, then style.
 * Required product truth: whatever the new component represents. Name the
 *   real object, the signal that drives each state, and the durable outcome
 *   before styling. Local state never stands in for a persisted result.
 *
 * Provenance: token values and motion curves adapted from Beautiful UI
 *   (https://www.beautifului.dev, MIT, (c) 2026 Shane Levine; see
 *   LICENSE-beautiful-ui.txt). Tertiary ink, accent fill, and text-on-tint
 *   colors were darkened to pass WCAG 4.5:1. Rewritten as plain CSS with no
 *   Tailwind, motion library, or icon package.
 *
 * MUI mapping (React + MUI + Vite products):
 *   - Keep the product theme authoritative. Map rather than replace:
 *     palette.background.default <- --bui-canvas, background.paper <- --bui-surface,
 *     text.primary/secondary/disabled <- --bui-ink / --bui-ink-2 / --bui-ink-4,
 *     divider <- --bui-line, primary.main <- --bui-accent,
 *     success/warning/error.main <- --bui-green / --bui-orange / --bui-red.
 *   - MUI color helpers (alpha, darken) need hex or rgb, not oklch. Use the hex
 *     column in references/tokens.md.
 *   - shape.borderRadius <- 8 (control). Use 6/10/14 via sx for chip/card/window.
 *   - transitions.easing.easeOut <- var(--bui-ease-out, var(--bui-default-ease-out)); durations.shorter <- 150.
 *   - Or emit these variables from the MUI theme with CssVarsProvider and keep
 *     the artifact CSS unchanged.
 * ───────────────────────────────────────────────────────────────────────── */

import { useEffect, useInsertionEffect, useState, type ReactNode } from "react";

export const FOUNDATION_CSS = `
:where(.bui) {
  /* surfaces: page < canvas < surface; inset/field sit inside surfaces */
  --bui-default-page: #fafafb;
  --bui-default-canvas: #f1f2f3;
  --bui-default-surface: #ffffff;
  --bui-default-inset: #f7f8f9;
  --bui-default-field: #f2f2f3;
  --bui-default-hover: #f4f5f6;
  --bui-default-hover-2: #e7e9eb;
  /* ink ramp: ink (primary) > ink-2 (secondary) > ink-3 (meta, AA) > ink-4 (decorative only) */
  --bui-default-ink: #1f2124;
  --bui-default-ink-2: #62656b;
  --bui-default-ink-3: #6b6f76;
  --bui-default-ink-4: #9a9da3;
  /* solid hairlines, not alpha */
  --bui-default-line: #ecedef;
  --bui-default-line-strong: #e0e2e5;
  --bui-default-line-soft: #f3f4f5;
  /* one accent */
  --bui-default-accent: #0b6fde;
  --bui-default-accent-ink: #0a60c4;
  --bui-default-accent-tint: #e9f3ff;
  --bui-default-on-accent: #ffffff;
  /* semantic: graphic color, text-on-tint ink, tint */
  --bui-default-green: #199a4d;  --bui-default-green-ink: #137638;  --bui-default-green-tint: #e8f5ed;
  --bui-default-orange: #ef720d; --bui-default-orange-ink: #b54708; --bui-default-orange-tint: #fdf1e5;
  --bui-default-red: #e3474c;    --bui-default-red-ink: #c53035;    --bui-default-red-tint: #fcecec;
  /* overlay chrome */
  --bui-default-tooltip-bg: #25272b;
  --bui-default-tooltip-fg: #f6f7f8;
  /* elevation: ring + layered soft shadow */
  --bui-default-shadow-hairline: 0 0 0 1px var(--bui-line, var(--bui-default-line));
  --bui-default-shadow-btn: 0 0 0 1px var(--bui-line-strong, var(--bui-default-line-strong)), 0 1px 1px rgb(16 18 22 / 0.04);
  --bui-default-shadow-card: 0 0 0 1px var(--bui-line, var(--bui-default-line)), 0 1px 2px rgb(16 18 22 / 0.04), 0 2px 6px rgb(16 18 22 / 0.04);
  --bui-default-shadow-raised: 0 0 0 1px var(--bui-line, var(--bui-default-line)), 0 2px 4px rgb(16 18 22 / 0.04), 0 6px 16px rgb(16 18 22 / 0.07);
  --bui-default-shadow-overlay: 0 0 0 1px var(--bui-line, var(--bui-default-line)), 0 4px 8px rgb(16 18 22 / 0.05), 0 12px 32px rgb(16 18 22 / 0.12);
  --bui-default-shadow-inset: inset 0 1px 2px rgb(0 0 0 / 0.08);
  /* type */
  --bui-default-font: "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --bui-default-mono: "JetBrains Mono", ui-monospace, "SF Mono", Consolas, monospace;
  --bui-default-text-micro: 10.5px; --bui-default-text-meta: 11.5px; --bui-default-text-sm: 12px;
  --bui-default-text-body-sm: 12.5px; --bui-default-text-body: 13px; --bui-default-text-title: 14px;
  --bui-default-text-lg: 16px; --bui-default-text-xl: 20px; --bui-default-text-2xl: 24px;
  /* concentric radii: inner radius = outer radius - padding */
  --bui-default-radius-chip: 6px; --bui-default-radius-control: 8px; --bui-default-radius-card: 10px;
  --bui-default-radius-window: 14px; --bui-default-radius-pill: 999px;
  /* spacing: 4px base with optical half-steps */
  --bui-default-space-1: 2px; --bui-default-space-2: 4px; --bui-default-space-3: 6px; --bui-default-space-4: 8px;
  --bui-default-space-5: 10px; --bui-default-space-6: 12px; --bui-default-space-8: 16px; --bui-default-space-10: 20px;
  --bui-default-space-12: 24px; --bui-default-space-16: 32px;
  /* motion */
  --bui-default-dur-instant: 100ms; --bui-default-dur-fast: 150ms; --bui-default-dur-base: 220ms;
  --bui-default-dur-slow: 320ms; --bui-default-dur-slower: 400ms;
  --bui-default-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --bui-default-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --bui-default-ease-link: cubic-bezier(0.16, 1, 0.3, 1);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :where(.bui):not(:where([data-theme="light"], [data-theme="light"] *)) {
    --bui-default-page: #17181a; --bui-default-canvas: #1c1d1f; --bui-default-surface: #232427; --bui-default-inset: #1f2022;
    --bui-default-field: #2b2c2f; --bui-default-hover: #2a2b2e; --bui-default-hover-2: #313236;
    --bui-default-ink: #f2f3f4; --bui-default-ink-2: #a5a8ad; --bui-default-ink-3: #8f9298; --bui-default-ink-4: #6c6f75;
    --bui-default-line: #2e3033; --bui-default-line-strong: #3a3c40; --bui-default-line-soft: #27282b;
    --bui-default-accent: #3d9aff; --bui-default-accent-ink: #7ec0ff; --bui-default-accent-tint: rgb(61 154 255 / 0.16); --bui-default-on-accent: #0d1014;
    --bui-default-green: #3cbb72;  --bui-default-green-ink: #5fd08e;  --bui-default-green-tint: rgb(60 187 114 / 0.14);
    --bui-default-orange: #f68f3c; --bui-default-orange-ink: #f8a360; --bui-default-orange-tint: rgb(246 143 60 / 0.14);
    --bui-default-red: #ee5c61;    --bui-default-red-ink: #f37d81;    --bui-default-red-tint: rgb(238 92 97 / 0.14);
    --bui-default-tooltip-bg: #111214; --bui-default-tooltip-fg: #f2f3f4;
    --bui-default-shadow-btn: 0 0 0 1px rgb(255 255 255 / 0.1), 0 1px 2px rgb(0 0 0 / 0.3);
    --bui-default-shadow-card: 0 0 0 1px rgb(255 255 255 / 0.11), 0 1px 2px rgb(0 0 0 / 0.2), 0 2px 6px rgb(0 0 0 / 0.2);
    --bui-default-shadow-raised: 0 0 0 1px rgb(255 255 255 / 0.13), 0 2px 10px rgb(0 0 0 / 0.22);
    --bui-default-shadow-overlay: 0 0 0 1px rgb(255 255 255 / 0.15), 0 8px 28px rgb(0 0 0 / 0.34);
    --bui-default-shadow-inset: inset 0 1px 2px rgb(0 0 0 / 0.4);
    color-scheme: dark;
  }
}
:where(.bui[data-theme="dark"]),
:where([data-theme="dark"] .bui, .dark.bui, .dark .bui):not(:where([data-theme="light"], [data-theme="light"] *)) {
  --bui-default-page: #17181a; --bui-default-canvas: #1c1d1f; --bui-default-surface: #232427; --bui-default-inset: #1f2022;
  --bui-default-field: #2b2c2f; --bui-default-hover: #2a2b2e; --bui-default-hover-2: #313236;
  --bui-default-ink: #f2f3f4; --bui-default-ink-2: #a5a8ad; --bui-default-ink-3: #8f9298; --bui-default-ink-4: #6c6f75;
  --bui-default-line: #2e3033; --bui-default-line-strong: #3a3c40; --bui-default-line-soft: #27282b;
  --bui-default-accent: #3d9aff; --bui-default-accent-ink: #7ec0ff; --bui-default-accent-tint: rgb(61 154 255 / 0.16); --bui-default-on-accent: #0d1014;
  --bui-default-green: #3cbb72;  --bui-default-green-ink: #5fd08e;  --bui-default-green-tint: rgb(60 187 114 / 0.14);
  --bui-default-orange: #f68f3c; --bui-default-orange-ink: #f8a360; --bui-default-orange-tint: rgb(246 143 60 / 0.14);
  --bui-default-red: #ee5c61;    --bui-default-red-ink: #f37d81;    --bui-default-red-tint: rgb(238 92 97 / 0.14);
  --bui-default-tooltip-bg: #111214; --bui-default-tooltip-fg: #f2f3f4;
  --bui-default-shadow-btn: 0 0 0 1px rgb(255 255 255 / 0.1), 0 1px 2px rgb(0 0 0 / 0.3);
  --bui-default-shadow-card: 0 0 0 1px rgb(255 255 255 / 0.11), 0 1px 2px rgb(0 0 0 / 0.2), 0 2px 6px rgb(0 0 0 / 0.2);
  --bui-default-shadow-raised: 0 0 0 1px rgb(255 255 255 / 0.13), 0 2px 10px rgb(0 0 0 / 0.22);
  --bui-default-shadow-overlay: 0 0 0 1px rgb(255 255 255 / 0.15), 0 8px 28px rgb(0 0 0 / 0.34);
  --bui-default-shadow-inset: inset 0 1px 2px rgb(0 0 0 / 0.4);
  color-scheme: dark;
}

.bui {
  font-family: var(--bui-font, var(--bui-default-font));
  font-size: var(--bui-text-body, var(--bui-default-text-body));
  line-height: 1.5;
  letter-spacing: -0.01em;
  color: var(--bui-ink, var(--bui-default-ink));
  -webkit-font-smoothing: antialiased;
  font-feature-settings: "cv11", "ss01";
}
.bui *, .bui *::before, .bui *::after { box-sizing: border-box; }
.bui button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
.bui button:disabled { cursor: default; }
.bui input, .bui textarea { font: inherit; color: inherit; }
.bui :focus-visible { outline: 2px solid var(--bui-accent, var(--bui-default-accent)); outline-offset: 2px; border-radius: 4px; }
.bui input:focus-visible, .bui textarea:focus-visible { outline: none; }
.bui .tnum, .bui-tnum { font-variant-numeric: tabular-nums; }
.bui .mono, .bui-mono { font-family: var(--bui-mono, var(--bui-default-mono)); }

/* card anatomy: bar (header) / pad (body) / footer */
.bui-card { background: var(--bui-surface, var(--bui-default-surface)); border-radius: var(--bui-radius-card, var(--bui-default-radius-card)); box-shadow: var(--bui-shadow-card, var(--bui-default-shadow-card)); overflow: hidden; }
.bui-card__bar { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid var(--bui-line, var(--bui-default-line)); }
.bui-card__pad { padding: 12px; }
.bui-card__footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px; }

/* buttons: pill by default; 27px canonical action height */
.bui-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 27px; padding: 0 12px;
  border-radius: var(--bui-radius-pill, var(--bui-default-radius-pill)); font-size: var(--bui-text-body, var(--bui-default-text-body)); font-weight: 500; line-height: 1; white-space: nowrap;
  transition: transform var(--bui-dur-fast, var(--bui-default-dur-fast)) ease-out, background-color var(--bui-dur-fast, var(--bui-default-dur-fast)) ease-out, opacity var(--bui-dur-fast, var(--bui-default-dur-fast)) ease-out; }
.bui-btn:active:not(:disabled) { transform: scale(0.96); }
.bui-btn:disabled { opacity: 0.5; }
.bui-btn--primary { background: var(--bui-ink, var(--bui-default-ink)); color: var(--bui-surface, var(--bui-default-surface)); }
.bui-btn--primary:hover:not(:disabled) { opacity: 0.9; }
.bui-btn--accent { background: var(--bui-accent, var(--bui-default-accent)); color: var(--bui-on-accent, var(--bui-default-on-accent)); }
.bui-btn--accent:hover:not(:disabled) { background: var(--bui-accent-ink, var(--bui-default-accent-ink)); }
.bui-btn--secondary { background: var(--bui-surface, var(--bui-default-surface)); color: var(--bui-ink, var(--bui-default-ink)); box-shadow: var(--bui-shadow-btn, var(--bui-default-shadow-btn)); }
.bui-btn--secondary:hover:not(:disabled) { background: var(--bui-inset, var(--bui-default-inset)); }
.bui-btn--ghost { background: var(--bui-hover-2, var(--bui-default-hover-2)); color: var(--bui-ink, var(--bui-default-ink)); }
.bui-btn--ghost:hover:not(:disabled) { background: var(--bui-line-strong, var(--bui-default-line-strong)); }
.bui-btn--quiet { color: var(--bui-ink-2, var(--bui-default-ink-2)); }
.bui-btn--quiet:hover:not(:disabled) { background: var(--bui-hover, var(--bui-default-hover)); color: var(--bui-ink, var(--bui-default-ink)); }
.bui-btn--danger { background: var(--bui-red-tint, var(--bui-default-red-tint)); color: var(--bui-red-ink, var(--bui-default-red-ink)); }
.bui-icon-btn { display: inline-flex; width: 28px; height: 28px; align-items: center; justify-content: center; flex-shrink: 0;
  border-radius: var(--bui-radius-control, var(--bui-default-radius-control)); color: var(--bui-ink-3, var(--bui-default-ink-3)); transition: background-color var(--bui-dur-instant, var(--bui-default-dur-instant)), color var(--bui-dur-instant, var(--bui-default-dur-instant)); }
.bui-icon-btn:hover:not(:disabled) { background: var(--bui-hover-2, var(--bui-default-hover-2)); color: var(--bui-ink-2, var(--bui-default-ink-2)); }

/* status pill: dot + label; color never carries meaning alone */
.bui-pill { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: var(--bui-radius-pill, var(--bui-default-radius-pill));
  font-size: var(--bui-text-meta, var(--bui-default-text-meta)); font-weight: 500; white-space: nowrap; background: var(--bui-inset, var(--bui-default-inset)); color: var(--bui-ink-2, var(--bui-default-ink-2)); }
.bui-pill--green { background: var(--bui-green-tint, var(--bui-default-green-tint)); color: var(--bui-green-ink, var(--bui-default-green-ink)); }
.bui-pill--orange { background: var(--bui-orange-tint, var(--bui-default-orange-tint)); color: var(--bui-orange-ink, var(--bui-default-orange-ink)); }
.bui-pill--red { background: var(--bui-red-tint, var(--bui-default-red-tint)); color: var(--bui-red-ink, var(--bui-default-red-ink)); }
.bui-pill--accent { background: var(--bui-accent-tint, var(--bui-default-accent-tint)); color: var(--bui-accent-ink, var(--bui-default-accent-ink)); }
.bui-token { display: inline; padding: 2px 6px; border-radius: 6px; font-family: var(--bui-mono, var(--bui-default-mono)); font-size: var(--bui-text-sm, var(--bui-default-text-sm));
  background: var(--bui-inset, var(--bui-default-inset)); color: var(--bui-ink-2, var(--bui-default-ink-2)); }

/* expandable region: animate grid rows 0fr -> 1fr, never height:auto */
.bui-collapse { display: grid; grid-template-rows: 0fr; opacity: 0;
  transition: grid-template-rows var(--bui-dur-slow, var(--bui-default-dur-slow)) var(--bui-ease-out, var(--bui-default-ease-out)), opacity var(--bui-dur-slow, var(--bui-default-dur-slow)) var(--bui-ease-out, var(--bui-default-ease-out)); }
.bui-collapse[data-open="true"] { grid-template-rows: 1fr; opacity: 1; }
.bui-collapse > * { min-height: 0; overflow: hidden; }

/* activity */
.bui-shimmer { background-image: linear-gradient(90deg, var(--bui-ink-3, var(--bui-default-ink-3)) 35%, var(--bui-ink, var(--bui-default-ink)) 50%, var(--bui-ink-3, var(--bui-default-ink-3)) 65%);
  background-size: 200% 100%; -webkit-background-clip: text; background-clip: text; color: transparent;
  animation: bui-shimmer 1.4s linear infinite; }
.bui-spinner { width: 12px; height: 12px; flex-shrink: 0; border-radius: 50%; border: 1.5px solid var(--bui-line-strong, var(--bui-default-line-strong));
  border-top-color: var(--bui-ink-2, var(--bui-default-ink-2)); animation: bui-spin 700ms linear infinite; }
.bui-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

.bui-enter { animation: bui-fade-up var(--bui-dur-slow, var(--bui-default-dur-slow)) var(--bui-ease-out, var(--bui-default-ease-out)) both; }
.bui-pop { animation: bui-pop-in 200ms var(--bui-ease-out, var(--bui-default-ease-out)) both; }

@keyframes bui-fade-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes bui-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes bui-pop-in { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
@keyframes bui-shimmer { from { background-position: 150% center; } to { background-position: -50% center; } }
@keyframes bui-spin { to { transform: rotate(360deg); } }
@keyframes bui-pixel { 0%, 100% { opacity: 0.15; } 18%, 42% { opacity: 1; } 62% { opacity: 0.15; } }
@keyframes bui-caret { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
@keyframes bui-eq { 0%, 100% { transform: scaleY(0.35); } 50% { transform: scaleY(1); } }
@keyframes bui-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@keyframes bui-word { from { opacity: 0; filter: blur(3px); } to { opacity: 1; filter: blur(0); } }

@media (prefers-reduced-motion: reduce) {
  .bui *, .bui *::before, .bui *::after {
    animation-duration: 0.01ms !important; animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important; scroll-behavior: auto !important;
  }
  .bui .bui-shimmer { color: var(--bui-ink-2, var(--bui-default-ink-2)); background: none; }
}
@media (hover: none) { .bui [data-hover-reveal] { opacity: 1 !important; } }
`;

/** Inject a stylesheet once per id. SSR-safe; artifacts call it for the foundation and their own CSS. */
export function useBuiStyles(id: string, css: string): void {
  useInsertionEffect(() => {
    if (typeof document === "undefined" || document.getElementById(id)) return;
    const el = document.createElement("style");
    el.id = id;
    el.textContent = css;
    document.head.appendChild(el);
  }, [id, css]);
}

export function useFoundation(): void {
  useBuiStyles("bui-foundation", FOUNDATION_CSS);
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** Elapsed time from a real start timestamp. Returns null when no start is known: never invent one. */
export function useElapsed(startedAt?: number | null, endedAt?: number | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt == null || endedAt != null) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [startedAt, endedAt]);
  if (startedAt == null) return null;
  return formatDuration((endedAt ?? now) - startedAt);
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s`;
}

/** One stroke icon family (24px grid, round caps). Decorative by default. */
const ICONS = {
  check: <path d="M20 6 9 17l-5-5" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronUp: <path d="m18 15-6-6-6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  spark: <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" />,
  search: <g><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></g>,
  copy: <g><rect x="9" y="9" width="12" height="12" rx="2.5" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></g>,
  retry: <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />,
  arrowUp: <path d="M12 19V5M5 12l7-7 7 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  file: <g><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></g>,
  pen: <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />,
  terminal: <path d="m4 17 6-5-6-5M12 19h8" />,
  lines: <path d="M4 6h16M4 12h16M4 18h10" />,
  external: <path d="M7 17 17 7M7 7h10v10" />,
  mic: <g><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></g>,
  clip: <path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />,
  globe: <g><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></g>,
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  sidebar: <g><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M9 4v16" /></g>,
  expand: <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />,
  collapse: <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />,
  dots: <g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></g>,
  alert: <g><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.5h.01" /></g>,
  clock: <g><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></g>,
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 14, stroke = 2, label, className }: {
  name: IconName; size?: number; stroke?: number; label?: string; className?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={name === "spark" ? "currentColor" : "none"}
      stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
      className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {ICONS[name]}
    </svg>
  );
}

/* ── Template: copy from here when starting a new component ───────────── */

const CSS = `
.bui-blank { width: 100%; max-width: 380px; }
.bui-blank__title { font-size: var(--bui-text-title, var(--bui-default-text-title)); font-weight: 500; }
.bui-blank__meta { font-size: var(--bui-text-sm, var(--bui-default-text-sm)); color: var(--bui-ink-3, var(--bui-default-ink-3)); }
.bui-blank__body { font-size: var(--bui-text-body, var(--bui-default-text-body)); line-height: 1.6; color: var(--bui-ink-2, var(--bui-default-ink-2)); min-height: 48px; }
.bui-blank__skeleton { height: 10px; border-radius: 4px; background: var(--bui-hover-2, var(--bui-default-hover-2)); margin: 6px 0; animation: bui-pulse 1.4s ease-in-out infinite; }
.bui-blank__empty { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 20px 0; text-align: center; }
.bui-blank__error { display: flex; gap: 8px; align-items: flex-start; color: var(--bui-red-ink, var(--bui-default-red-ink)); }
.bui-blank[aria-disabled="true"] { opacity: 0.6; }
`;

/** Every state is named, reachable from a real signal, and rendered on purpose. */
export type BlankState =
  | { kind: "idle" }
  | { kind: "loading"; startedAt?: number }
  | { kind: "empty"; hint?: string }
  | { kind: "ready"; body: ReactNode; updatedAt?: string }
  | { kind: "failure"; message: string; onRetry?: () => void }
  | { kind: "disabled"; reason: string };

export function BlankArtifact({ title, state, action }: {
  title: string;
  state: BlankState;
  /** the one primary action, if the component has one */
  action?: { label: string; onClick: () => void; pending?: boolean };
}) {
  useFoundation();
  useBuiStyles("bui-blank", CSS);
  const elapsed = useElapsed(state.kind === "loading" ? state.startedAt : null);
  const disabled = state.kind === "disabled";

  return (
    <section className="bui bui-blank bui-card" aria-disabled={disabled || undefined}
      aria-busy={state.kind === "loading" || undefined}>
      <header className="bui-card__bar">
        <h3 className="bui-blank__title" style={{ margin: 0 }}>{title}</h3>
        {state.kind === "ready" && state.updatedAt && (
          <span className="bui-blank__meta tnum" style={{ marginLeft: "auto" }}>Updated {state.updatedAt}</span>
        )}
        {state.kind === "loading" && elapsed && (
          <span className="bui-blank__meta mono tnum" style={{ marginLeft: "auto" }} aria-hidden>{elapsed}</span>
        )}
      </header>

      <div className="bui-card__pad bui-blank__body" role={state.kind === "failure" ? "alert" : undefined}>
        {state.kind === "idle" && <span>Nothing has run yet.</span>}
        {state.kind === "loading" && (
          <div role="status">
            <span className="bui-sr-only">Loading {title}</span>
            <div className="bui-blank__skeleton" style={{ width: "92%" }} />
            <div className="bui-blank__skeleton" style={{ width: "64%" }} />
          </div>
        )}
        {state.kind === "empty" && (
          <div className="bui-blank__empty">
            <span style={{ color: "var(--bui-ink, var(--bui-default-ink))", fontWeight: 500 }}>Nothing here yet</span>
            {state.hint && <span className="bui-blank__meta">{state.hint}</span>}
          </div>
        )}
        {state.kind === "ready" && <div className="bui-enter">{state.body}</div>}
        {state.kind === "failure" && (
          <div className="bui-blank__error">
            <Icon name="alert" size={15} />
            <span>{state.message}</span>
          </div>
        )}
        {state.kind === "disabled" && <span className="bui-blank__meta">{state.reason}</span>}
      </div>

      {(action || state.kind === "failure") && (
        <footer className="bui-card__footer" style={{ justifyContent: "flex-end" }}>
          {state.kind === "failure" && state.onRetry && (
            <button type="button" className="bui-btn bui-btn--ghost" onClick={state.onRetry}>
              <Icon name="retry" size={12} /> Retry
            </button>
          )}
          {action && (
            <button type="button" className="bui-btn bui-btn--accent" onClick={action.onClick}
              disabled={disabled || action.pending || state.kind === "loading"}>
              {action.pending ? <><span className="bui-spinner" aria-hidden /> Working</> : action.label}
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
