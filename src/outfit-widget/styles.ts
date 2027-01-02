// Self-contained widget CSS (injected once), shared by the web page and the MCP app bundle.
export const OUTFIT_WIDGET_STYLE_ID = 'daywear-outfit-widget-styles';

export const outfitWidgetCss = `
.ow-root{--ow-bg:#f7f6f2;--ow-card:#fff;--ow-ink:#1c1917;--ow-ink2:#57534e;--ow-muted:#78716c;--ow-border:#e2ded5;--ow-pill:#f1efe9;--ow-accent:#1c1917;--ow-on-accent:#f7f6f2;--ow-fit-bg:#ecfdf5;--ow-fit-ink:#065f46;--ow-target:40px;
  --ow-ease:cubic-bezier(.2,.8,.2,1);--ow-spring:cubic-bezier(.2,.9,.25,1.15);--ow-fast:150ms;--ow-med:240ms;--ow-slow:380ms;--ow-enter:420ms;--ow-savebar-h:76px;
  box-sizing:border-box;position:relative;width:100%;max-width:520px;margin:0 auto;padding-bottom:calc(var(--ow-savebar-h) + 20px);color:var(--ow-ink);font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column;gap:12px}
.ow-root *{box-sizing:border-box}
.ow-root [hidden]{display:none!important}
@media (pointer:coarse){.ow-root{--ow-target:44px}}
.ow-root :is(button,[role=button],[role=slider],a):focus-visible{outline:2px solid #285fcb;outline-offset:2px}
.ow-root :is(button,.ow-card,.ow-piece-chip,.ow-look,.ow-btn,.ow-flip):active:not(:disabled){transform:scale(.97);transition:transform var(--ow-fast) var(--ow-ease)}
.ow-header{display:flex;flex-direction:column;gap:6px;padding:0 2px}
.ow-eyebrow{font-size:10.5px;font-weight:700;letter-spacing:.16em;color:var(--ow-muted)}
.ow-title{margin:0;font-size:22px;line-height:1.15;font-weight:600;letter-spacing:-.01em}
.ow-chips{display:flex;flex-wrap:wrap;gap:6px}
.ow-chip{display:inline-flex;align-items:center;min-height:24px;padding:0 10px;border-radius:999px;background:var(--ow-pill);color:var(--ow-ink2);font-size:12px;font-weight:500}
.ow-notice{font-size:12px;color:#92400e;background:#fef3c7;border:1px solid #fde68a;border-radius:10px;padding:6px 10px}
.ow-looks{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px}
.ow-looks::-webkit-scrollbar{display:none}
.ow-look{flex:none;min-height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--ow-border);background:var(--ow-card);color:var(--ow-ink2);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis;transition:background var(--ow-fast) var(--ow-ease),color var(--ow-fast) var(--ow-ease),border-color var(--ow-fast) var(--ow-ease),transform var(--ow-fast) var(--ow-ease)}
.ow-look[aria-pressed=true]{background:var(--ow-accent);border-color:var(--ow-accent);color:var(--ow-on-accent)}
.ow-stage{position:relative;width:100%;aspect-ratio:4/5;max-height:min(64vh,680px);min-height:360px;border-radius:24px;background:radial-gradient(120% 80% at 50% 18%,#fff 0%,#fbfaf7 55%,#f1efe9 100%);border:1px solid var(--ow-border);overflow:hidden;touch-action:pan-y;user-select:none;-webkit-user-select:none;cursor:grab;perspective:1100px;perspective-origin:50% 42%;-webkit-tap-highlight-color:transparent}
.ow-stage.is-dragging{cursor:grabbing}
.ow-root.is-turntable .ow-figure,.ow-root.is-turntable .ow-piece{transform-style:flat}
.ow-face.ow-billboard img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:center;filter:drop-shadow(0 10px 18px rgba(28,25,23,.12))}
.ow-face.ow-billboard img.ow-frame-prev{z-index:2;pointer-events:none;transition:opacity 110ms var(--ow-ease)}
.ow-face.ow-billboard img.ow-frame-curr{z-index:1}
.ow-piece.is-selected .ow-face.ow-billboard img.ow-frame-curr{filter:drop-shadow(0 0 0.5px #1c1917) drop-shadow(0 0 8px rgba(40,95,203,.42))}
.ow-floor{position:absolute;left:50%;bottom:64px;width:46%;height:5%;transform:translateX(-50%) scaleX(var(--ow-floor,1));border-radius:50%;background:radial-gradient(closest-side,rgba(28,25,23,.16),rgba(28,25,23,0));pointer-events:none;will-change:transform}
.ow-figure{position:absolute;inset:0;transform-style:preserve-3d;will-change:transform,opacity;opacity:1;transition:opacity var(--ow-enter) var(--ow-ease)}
.ow-piece{position:absolute;transform-style:preserve-3d;cursor:pointer;outline:none;will-change:transform}
/* Animate the flat image leaves: opacity on a preserve-3d piece would flatten its depth planes. */
.ow-piece.is-enter .ow-face>*{animation:ow-enter var(--ow-slow) var(--ow-spring) both}
.ow-piece.is-exit{pointer-events:none}
.ow-piece.is-exit .ow-face>*{animation:ow-exit var(--ow-med) var(--ow-ease) both}
@keyframes ow-enter{from{opacity:0;translate:0 14px;scale:.94}to{opacity:1;translate:0 0;scale:1}}
@keyframes ow-exit{from{opacity:1;translate:0 0;scale:1}to{opacity:0;translate:0 -8px;scale:.96}}
.ow-face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden;transform-style:flat;will-change:transform}
.ow-face img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none;filter:brightness(var(--ow-shade,1));opacity:0;transition:opacity var(--ow-med) var(--ow-ease)}
.ow-face.ow-billboard img{opacity:1}
.ow-face img.is-outgoing{opacity:0}
.ow-face img.is-incoming{opacity:0}
.ow-face img.is-ready{opacity:1}
.ow-face.is-mirrored img{transform:scaleX(-1);filter:brightness(calc(var(--ow-shade,1) * .86)) saturate(.92)}
.ow-face.is-bottom img{object-position:50% 0}
.ow-face.is-top img{object-position:50% 100%}
.ow-sheen{position:absolute;inset:0;pointer-events:none;overflow:hidden;mix-blend-mode:soft-light;opacity:var(--ow-sheen-o,.2);-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;will-change:opacity}
.ow-sheen::after{content:'';position:absolute;inset:0 -80%;background:linear-gradient(100deg,rgba(255,255,255,0) 38%,rgba(255,255,255,.75) 50%,rgba(255,255,255,0) 62%);transform:translateX(calc((50 - var(--ow-sheen, 50)) * 1.6%));will-change:transform}
.ow-piece.is-selected .ow-face img{filter:brightness(var(--ow-shade,1)) drop-shadow(0 0 0.5px #1c1917) drop-shadow(0 0 6px rgba(40,95,203,.45))}
.ow-placeholder{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.ow-placeholder svg{width:100%;height:100%}
.ow-skeleton{position:absolute;inset:52px 8% 76px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:10px;pointer-events:none;opacity:0;transition:opacity var(--ow-enter) var(--ow-ease);z-index:2}
.ow-root.is-preparing .ow-skeleton{opacity:1}
.ow-root.is-preparing .ow-figure,.ow-root.is-preparing .ow-pieces{opacity:0}
.ow-root.is-revealed .ow-piece .ow-face img.is-ready{animation:ow-reveal var(--ow-enter) var(--ow-ease) both}
@keyframes ow-reveal{from{opacity:0;scale:.96}to{opacity:1;scale:1}}
.ow-skel-bone{border-radius:18px;background:linear-gradient(90deg,#ece8df 0%,#f7f4ee 45%,#ece8df 90%);background-size:220% 100%;animation:ow-shimmer 1.2s linear infinite}
.ow-skel-top{width:58%;height:42%}
.ow-skel-bottom{width:42%;height:36%}
@keyframes ow-shimmer{from{background-position:100% 0}to{background-position:-100% 0}}
.ow-readout{position:absolute;top:12px;left:12px;display:flex;gap:6px;align-items:center;pointer-events:none}
.ow-pill{min-height:24px;display:inline-flex;align-items:center;padding:0 10px;border-radius:999px;background:rgba(255,255,255,.88);border:1px solid var(--ow-border);font-size:11.5px;font-weight:600;color:var(--ow-ink2);backdrop-filter:blur(6px);transition:opacity var(--ow-fast) var(--ow-ease),transform var(--ow-fast) var(--ow-ease)}
.ow-pill.is-estimate{color:#92400e;border-color:#fde68a;background:rgba(254,243,199,.92);opacity:0;transform:translateY(-4px);pointer-events:none}
.ow-pill.is-estimate.is-visible{opacity:1;transform:none}
.ow-hint{position:absolute;left:50%;bottom:60px;transform:translateX(-50%);font-size:11.5px;color:var(--ow-muted);background:rgba(255,255,255,.82);padding:4px 10px;border-radius:999px;pointer-events:none;white-space:nowrap;transition:opacity var(--ow-slow) var(--ow-ease)}
.ow-hint.is-hidden{opacity:0}
.ow-flip{position:absolute;top:10px;right:10px;min-width:var(--ow-target);min-height:var(--ow-target);padding:0 12px;border-radius:999px;border:1px solid var(--ow-border);background:rgba(255,255,255,.92);color:var(--ow-ink);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:transform var(--ow-fast) var(--ow-ease),background var(--ow-fast) var(--ow-ease)}
.ow-scrub{position:absolute;left:10px;right:10px;bottom:6px;height:48px;touch-action:none;cursor:ew-resize;outline:none;border-radius:16px}
.ow-scrub-track{position:absolute;left:18px;right:18px;top:38%;height:6px;margin-top:-3px;border-radius:999px;background:linear-gradient(90deg,#e7e3da,#d8d3c8 50%,#e7e3da)}
.ow-tick{position:absolute;top:50%;width:2px;height:14px;margin:-7px 0 0 -1px;border-radius:2px;background:#b9b2a6}
.ow-tick-label{position:absolute;top:calc(50% + 10px);transform:translateX(-50%);font-size:10px;font-weight:600;letter-spacing:.06em;color:var(--ow-muted);text-transform:uppercase}
.ow-tick-label.is-start{transform:none}.ow-tick-label.is-end{transform:translateX(-100%)}
.ow-scrub-thumb{position:absolute;top:50%;left:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;border:1px solid #cfc8bb;box-shadow:0 2px 8px rgba(28,25,23,.18);display:flex;align-items:center;justify-content:center;will-change:transform}
.ow-scrub-thumb::after{content:'';width:8px;height:8px;border-radius:50%;background:var(--ow-accent)}
.ow-pieces{display:flex;gap:8px;overflow-x:auto;padding:2px;scrollbar-width:none;transition:opacity var(--ow-enter) var(--ow-ease)}
.ow-pieces::-webkit-scrollbar{display:none}
.ow-piece-chip{flex:none;display:flex;align-items:center;gap:8px;min-height:var(--ow-target);max-width:210px;padding:4px 12px 4px 4px;border-radius:14px;border:1px solid var(--ow-border);background:var(--ow-card);color:var(--ow-ink);font:inherit;text-align:left;cursor:pointer;transition:border-color var(--ow-fast) var(--ow-ease),box-shadow var(--ow-fast) var(--ow-ease),transform var(--ow-fast) var(--ow-ease)}
.ow-piece-chip[aria-pressed=true]{border-color:var(--ow-ink);box-shadow:0 0 0 1px var(--ow-ink)}
.ow-piece-chip.is-add{padding:0 14px;border-style:dashed;color:var(--ow-ink2);font-size:12.5px;font-weight:600}
.ow-chip-thumb{width:36px;height:36px;border-radius:10px;background:var(--ow-pill);display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none}
.ow-chip-thumb img{width:100%;height:100%;object-fit:contain;opacity:1;transition:opacity var(--ow-fast) var(--ow-ease)}
.ow-chip-thumb img.is-pending,.ow-card-thumb img.is-pending{opacity:0}
.ow-chip-copy{display:flex;flex-direction:column;min-width:0}
.ow-chip-slot{font-size:9.5px;font-weight:700;letter-spacing:.1em;color:var(--ow-muted)}
.ow-chip-name{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ow-swatch{width:18px;height:18px;border-radius:50%}
.ow-tray-host{height:0;min-height:0!important;overflow:hidden;opacity:0;transition:opacity var(--ow-med) var(--ow-ease);pointer-events:none}
.ow-tray-host.is-open{opacity:1;pointer-events:auto}
.ow-tray-clip{overflow:hidden;min-height:0}
.ow-tray{border:1px solid var(--ow-border);background:var(--ow-card);border-radius:20px;padding:12px 12px calc(12px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:10px;scroll-margin-bottom:calc(var(--ow-savebar-h) + 16px)}
.ow-tray-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ow-tray-title{display:flex;flex-direction:column}
.ow-tray-title h3{margin:0;font-size:15px;font-weight:600}
.ow-tray-title span{font-size:11.5px;color:var(--ow-muted)}
.ow-tray-actions{display:flex;gap:6px}
.ow-btn{min-height:36px;padding:0 12px;border-radius:10px;border:1px solid var(--ow-border);background:var(--ow-card);color:var(--ow-ink);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;transition:transform var(--ow-fast) var(--ow-ease),background var(--ow-fast) var(--ow-ease),color var(--ow-fast) var(--ow-ease)}
.ow-btn.is-danger{color:#9f1239;border-color:#fecdd3}
.ow-btn.is-primary{min-height:44px;padding:0 20px;border-radius:12px;background:var(--ow-accent);border-color:var(--ow-accent);color:var(--ow-on-accent)}
.ow-btn.is-primary.is-saved{background:#065f46;border-color:#065f46;color:#fff;animation:ow-saved var(--ow-slow) var(--ow-spring)}
@keyframes ow-saved{from{transform:scale(.96)}to{transform:scale(1)}}
.ow-btn:disabled{opacity:.5;cursor:default}
.ow-tray-list{display:flex;gap:8px;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:2px}
.ow-card{flex:none;width:118px;scroll-snap-align:start;display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:14px;border:1px solid var(--ow-border);background:var(--ow-card);color:var(--ow-ink);font:inherit;text-align:left;cursor:pointer;transition:border-color var(--ow-fast) var(--ow-ease),box-shadow var(--ow-fast) var(--ow-ease),transform var(--ow-fast) var(--ow-ease);animation:ow-card-in var(--ow-slow) var(--ow-ease) both;animation-delay:calc(var(--ow-card-i,0) * 36ms)}
@keyframes ow-card-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.ow-card[aria-pressed=true]{border-color:var(--ow-ink);box-shadow:0 0 0 1px var(--ow-ink)}
.ow-card-thumb{height:86px;border-radius:10px;background:var(--ow-pill);display:flex;align-items:center;justify-content:center;overflow:hidden}
.ow-card-thumb img{width:100%;height:100%;object-fit:contain;padding:4px;opacity:1;transition:opacity var(--ow-fast) var(--ow-ease)}
.ow-fly{position:fixed;z-index:30;pointer-events:none;border-radius:12px;overflow:hidden;background:var(--ow-pill);box-shadow:0 10px 28px rgba(28,25,23,.18);will-change:transform,opacity}
.ow-fly img{width:100%;height:100%;object-fit:contain}
.ow-card-name{font-size:12px;font-weight:600;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ow-card-meta{font-size:11px;color:var(--ow-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ow-badges{display:flex;flex-wrap:wrap;gap:4px;min-height:18px}
.ow-badge{font-size:9.5px;font-weight:700;letter-spacing:.04em;padding:2px 6px;border-radius:6px;background:var(--ow-pill);color:var(--ow-ink2)}
.ow-badge.is-fit{background:var(--ow-fit-bg);color:var(--ow-fit-ink)}
.ow-badge.is-on{background:var(--ow-accent);color:var(--ow-on-accent)}
.ow-empty{font-size:12.5px;color:var(--ow-muted);margin:0}
.ow-savebar{position:sticky;bottom:0;z-index:6;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px));margin:0 -2px;border-radius:18px;background:rgba(247,246,242,.94);border:1px solid var(--ow-border);backdrop-filter:blur(10px)}
.ow-status{font-size:12.5px;color:var(--ow-ink2);min-width:0;transition:color var(--ow-fast) var(--ow-ease),opacity var(--ow-fast) var(--ow-ease)}
.ow-status.is-saved{color:#065f46;font-weight:600}
.ow-status.is-error{color:#9f1239}
.ow-save-actions{display:flex;gap:8px;flex:none}
.ow-link{font-size:12.5px;font-weight:600;color:var(--ow-ink);text-decoration:underline;text-underline-offset:3px;background:none;border:0;padding:0;cursor:pointer;font-family:inherit}
.ow-root.is-reduced .ow-figure{transform:none!important}
.ow-root.is-reduced .ow-face{backface-visibility:visible;-webkit-backface-visibility:visible;transition:opacity 160ms ease}
.ow-root.is-reduced .ow-face.ow-back{transform:none!important;opacity:0}
.ow-root.is-reduced.show-back .ow-face.ow-front{opacity:0}
.ow-root.is-reduced.show-back .ow-face.ow-back{opacity:1}
.ow-root.is-reduced .ow-piece.is-enter .ow-face>*,.ow-root.is-reduced .ow-piece.is-exit .ow-face>*{animation:ow-fade 160ms ease both}
.ow-root.is-reduced .ow-skel-bone,.ow-root.is-reduced .ow-card{animation:none}
.ow-root.is-reduced .ow-tray-host{transition:opacity 140ms ease,grid-template-rows 140ms ease}
.ow-root.is-reduced .ow-figure,.ow-root.is-reduced .ow-skeleton,.ow-root.is-reduced .ow-pieces{transition-duration:140ms}
.ow-root.is-reduced.is-revealed .ow-piece .ow-face img.is-ready{animation:ow-fade 140ms ease both}
@keyframes ow-fade{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){
  .ow-root{--ow-fast:1ms;--ow-med:120ms;--ow-slow:140ms;--ow-enter:140ms}
  .ow-skel-bone,.ow-card{animation:none}
  .ow-piece.is-enter .ow-face>*,.ow-piece.is-exit .ow-face>*{animation:ow-fade 140ms ease both}
}
@media (min-width:860px){.ow-root.is-wide{max-width:980px;padding-bottom:0;display:grid;grid-template-columns:minmax(0,1fr) 360px;grid-template-areas:"header header" "looks looks" "stage side" "pieces side";column-gap:20px;align-items:start}
  .ow-root.is-wide .ow-header{grid-area:header}.ow-root.is-wide .ow-looks{grid-area:looks}.ow-root.is-wide .ow-stage{grid-area:stage}.ow-root.is-wide .ow-pieces{grid-area:pieces;flex-wrap:wrap}
  .ow-root.is-wide .ow-side{grid-area:side;display:flex;flex-direction:column;gap:12px;position:sticky;top:12px}
  .ow-root.is-wide .ow-tray-list{flex-wrap:wrap;overflow:visible}
  .ow-root.is-wide .ow-savebar{position:static}}
.ow-side{display:contents}
`;

export function injectOutfitWidgetStyles(doc: Document = document): void {
  if (doc.getElementById(OUTFIT_WIDGET_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = OUTFIT_WIDGET_STYLE_ID;
  style.textContent = outfitWidgetCss;
  doc.head.appendChild(style);
}
