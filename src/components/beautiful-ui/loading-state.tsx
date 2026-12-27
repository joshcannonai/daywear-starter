/* ─────────────────────────────────────────────────────────────────────────
 * LOADING STATE — pixel-grid loader + verb label + measured elapsed time.
 *
 * Communicates: work has started and no meaningful output exists yet.
 * Use when: a run is in flight before its first token, row, or result. Once
 *   output exists, hand off to Thinking, Streaming Text, or Task Rows.
 * Required product truth: a real start timestamp (elapsed is hidden without
 *   one), an honest verb phrase from the run's current phase, and a cancel or
 *   timeout path for long work. When the run exceeds `slowAfterMs`, escalate to
 *   "taking longer" with a cancel control rather than looping forever.
 *
 * States: running | slow (escalated) | cancelled | failed. Stop rendering it on
 *   success; the result replaces it.
 * Anatomy: 3x3 grid of 4px cells (1.5px gap), chevron wavefront (650ms cycle,
 *   90ms per diagonal step) or perimeter orbit (950ms, 110ms per cell);
 *   13px/500 shimmer label; 12px mono tabular elapsed.
 * Motion: reduced motion freezes the grid at its dim frame and drops the
 *   shimmer; elapsed keeps counting.
 * Provenance: structure and timings adapted from Beautiful UI LoadingState
 *   (MIT, see LICENSE-beautiful-ui.txt). The meme-video variant is omitted.
 * MUI mapping: render inside a Box with role="status"; label uses
 *   Typography variant body2 weight 500; keep the grid as plain spans.
 * ───────────────────────────────────────────────────────────────────────── */

import { useEffect, useState } from "react";
import { cx, Icon, useBuiStyles, useElapsed, useFoundation } from "./blank";

const CSS = `
.bui-loading { display: inline-flex; flex-direction: column; gap: 6px; }
.bui-loading__row { display: inline-flex; align-items: center; gap: 10px; }
.bui-loading__grid { display: grid; grid-template-columns: repeat(3, 4px); gap: 1.5px; flex-shrink: 0; }
.bui-loading__cell { width: 4px; height: 4px; border-radius: 1px; background: var(--bui-ink, var(--bui-default-ink)); opacity: 0.15; }
.bui-loading__grid[data-round="true"] .bui-loading__cell { border-radius: 50%; }
.bui-loading__cell[data-off="true"] { opacity: 0.07; }
.bui-loading__label { font-size: var(--bui-text-body, var(--bui-default-text-body)); font-weight: 500; }
.bui-loading__elapsed { font-family: var(--bui-mono, var(--bui-default-mono)); font-size: var(--bui-text-sm, var(--bui-default-text-sm)); color: var(--bui-ink-3, var(--bui-default-ink-3)); font-variant-numeric: tabular-nums; }
.bui-loading__note { display: inline-flex; align-items: center; gap: 8px; font-size: var(--bui-text-sm, var(--bui-default-text-sm)); color: var(--bui-ink-2, var(--bui-default-ink-2)); animation: bui-fade-in 250ms ease-out both; }
.bui-loading[data-state="failed"] .bui-loading__label { color: var(--bui-red-ink, var(--bui-default-red-ink)); }
.bui-loading[data-state="cancelled"] .bui-loading__label { color: var(--bui-ink-3, var(--bui-default-ink-3)); }
@media (prefers-reduced-motion: reduce) { .bui-loading__cell { animation: none !important; } }
`;

type Variant = "drive" | "dots" | "orbit";
export type LoadingStatus = "running" | "cancelled" | "failed";

const CHEVRON = Array.from({ length: 9 }, (_, i) => ((i % 3) + Math.abs(Math.floor(i / 3) - 1)) * 90);
const ORBIT_ORDER = [0, 1, 2, 5, 8, 7, 6, 3];
const ORBIT = Array.from({ length: 9 }, (_, i) => (ORBIT_ORDER.includes(i) ? ORBIT_ORDER.indexOf(i) * 110 : null));

export function LoaderGrid({ variant = "drive", active = true }: { variant?: Variant; active?: boolean }) {
  const delays = variant === "orbit" ? ORBIT : CHEVRON;
  const dur = variant === "orbit" ? 950 : 650;
  return (
    <span className="bui-loading__grid" data-round={variant === "dots"} aria-hidden>
      {delays.map((delay, i) => (
        <span key={i} className="bui-loading__cell" data-off={delay === null}
          style={active && delay !== null ? { animation: `bui-pixel ${dur}ms ease-in-out ${delay}ms infinite` } : undefined} />
      ))}
    </span>
  );
}

export default function LoadingState({
  label,
  status = "running",
  startedAt,
  variant = "drive",
  slowAfterMs = 30_000,
  onCancel,
  error,
}: {
  /** present-participle phrase from the real phase: "Reading the export" */
  label: string;
  status?: LoadingStatus;
  /** epoch ms when the run actually started; elapsed is hidden without it */
  startedAt?: number;
  variant?: Variant;
  /** escalate to a "taking longer" note with cancel after this long */
  slowAfterMs?: number;
  onCancel?: () => void;
  error?: string;
}) {
  useFoundation();
  useBuiStyles("bui-loading", CSS);
  const running = status === "running";
  const elapsed = useElapsed(startedAt, running ? null : Date.now());
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!running || startedAt == null) return setSlow(false);
    const remaining = startedAt + slowAfterMs - Date.now();
    if (remaining <= 0) return setSlow(true);
    const id = window.setTimeout(() => setSlow(true), remaining);
    return () => window.clearTimeout(id);
  }, [running, startedAt, slowAfterMs]);

  const text = status === "failed" ? error ?? "Run failed" : status === "cancelled" ? "Cancelled" : label;

  return (
    <div className="bui bui-loading" data-state={slow && running ? "slow" : status}>
      <div className="bui-loading__row" role={status === "failed" ? "alert" : "status"}>
        {running ? <LoaderGrid variant={variant} /> : <Icon name={status === "failed" ? "alert" : "x"} size={14} />}
        <span className={cx("bui-loading__label", running && "bui-shimmer")}>{text}</span>
        {elapsed && <span className="bui-loading__elapsed" aria-hidden>{elapsed}</span>}
      </div>
      {slow && running && (
        <div className="bui-loading__note">
          Taking longer than usual
          {onCancel && <button type="button" className="bui-btn bui-btn--ghost" onClick={onCancel}>Cancel</button>}
        </div>
      )}
    </div>
  );
}
