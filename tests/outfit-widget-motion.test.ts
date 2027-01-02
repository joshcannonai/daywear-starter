import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  clearPreparedImageCache,
  prepareGarmentImage,
  preparedImageCacheSize,
  sizedGarmentUrl,
} from '../src/outfit-widget/image-prep';
import { outfitWidgetCss } from '../src/outfit-widget/styles';

const widgetSource = await readFile(join(import.meta.dir, '../src/outfit-widget/widget.ts'), 'utf8');
const imagePrepSource = await readFile(join(import.meta.dir, '../src/outfit-widget/image-prep.ts'), 'utf8');
const widgetViewSource = await readFile(join(import.meta.dir, '../src/outfit-widget/OutfitWidgetView.tsx'), 'utf8');

class FakeImage {
  crossOrigin = '';
  decoding = 'async';
  naturalWidth = 8;
  naturalHeight = 10;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode() {
    return Promise.resolve();
  }
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

describe('outfit widget image cache', () => {
  test('reuses one prepare promise per URL and keeps the cache warm', async () => {
    const previous = globalThis.Image;
    // bun:test has no DOM Image; stub just enough for the cache path.
    (globalThis as { Image: typeof FakeImage }).Image = FakeImage;
    try {
      clearPreparedImageCache();
      const url = '/demo/blue-tee.png';
      const first = prepareGarmentImage(url);
      const second = prepareGarmentImage(url);
      expect(second).toBe(first);
      expect(preparedImageCacheSize()).toBe(1);
      await first;
      expect(prepareGarmentImage(url)).toBe(first);
    } finally {
      globalThis.Image = previous;
      clearPreparedImageCache();
    }
  });

  test('decodes display sources before the widget paints them', () => {
    expect(imagePrepSource).toContain('decodeDisplaySrc');
    expect(imagePrepSource).toContain('img.decode');
    expect(widgetSource).toContain('decodeDisplaySrc');
    expect(widgetSource).toContain('prepareAndDecode');
    expect(sizedGarmentUrl('https://abc.supabase.co/storage/v1/object/public/closet-photos/tee.webp')).toContain('/storage/v1/render/image/');
    expect(sizedGarmentUrl('/demo/blue-tee.png')).toBe('/demo/blue-tee.png');
    expect(widgetSource).toContain("class: 'is-incoming'");
    expect(widgetSource).toContain('revealWhenFacesReady');
    expect(outfitWidgetCss).toContain('.ow-face img.is-incoming{opacity:0}');
  });
});

describe('outfit widget motion invariants', () => {
  test('keeps piece nodes stable while spinning and never keys a piece by angle', () => {
    expect(widgetSource).toContain("data-piece-id");
    expect(widgetSource).toContain('pieceViews.get(piece.id)');
    expect(widgetSource).not.toMatch(/key=\{?.*angle/);
    expect(widgetSource).toContain('view.root.remove()');
    // Spin updates transforms in applySpin; it does not rebuild the figure.
    const applySpin = widgetSource.slice(widgetSource.indexOf('function applySpin'), widgetSource.indexOf('function tick'));
    expect(applySpin).toContain('figure.style.transform');
    expect(applySpin).not.toContain('renderFigure');
    expect(applySpin).not.toContain('replaceChildren');
  });

  test('does not remount the swap tray on a piece swap', () => {
    const swapIn = widgetSource.slice(widgetSource.indexOf('function swapIn'), widgetSource.indexOf('function removeTarget'));
    expect(swapIn).toContain('syncTraySelection');
    expect(swapIn).not.toContain('renderTray');
    expect(swapIn).not.toContain('renderAll');
    expect(widgetSource).toContain('refreshTrayImages');
    expect(widgetSource).toContain('data-chip-slot');
    expect(widgetSource).toContain('refreshPieceThumbs');
    const renderPiecesBar = widgetSource.slice(widgetSource.indexOf('function renderPiecesBar'), widgetSource.indexOf('function revealTray'));
    expect(renderPiecesBar).not.toContain('replaceChildren');
    expect(widgetSource).toContain('exitingId');
    expect(outfitWidgetCss).toContain('.ow-piece.is-exit');
  });

  test('does not hide an already painted figure when the same payload is applied again', () => {
    expect(widgetSource).toContain('if (next === payload) return');
    expect(widgetViewSource).toContain('appliedPayload.current === payload');
  });

  test('keeps both faces mounted and uses transform/opacity tray motion', () => {
    expect(outfitWidgetCss).toContain('backface-visibility:hidden');
    expect(outfitWidgetCss).toContain('will-change:transform');
    expect(outfitWidgetCss).toContain('.ow-tray-host.is-open');
    expect(outfitWidgetCss).toContain('--ow-savebar-h');
    expect(outfitWidgetCss).toContain('prefers-reduced-motion');
    expect(widgetSource).toContain('flySwapFromTray');
    expect(widgetSource).toContain('is-preparing');
    expect(outfitWidgetCss).not.toContain('loading: \'lazy\'');
    expect(widgetSource).not.toContain("loading: 'lazy'");
  });

  test('reveals the current outfit before alternatives finish preparing', () => {
    const warmLooks = widgetSource.slice(widgetSource.indexOf('const warmLooks'), widgetSource.indexOf('const syncSaveBarHeight'));
    expect(warmLooks).toContain('rememberPrepared(frontUrls)');
    expect(warmLooks).toContain('rememberPrepared(backUrls)');
    expect(warmLooks).toContain('rememberPrepared(laterUrls)');
    expect(warmLooks.indexOf('rememberPrepared(frontUrls)')).toBeLessThan(warmLooks.indexOf('rememberPrepared(backUrls)'));
    expect(warmLooks.indexOf('rememberPrepared(frontUrls)')).toBeLessThan(warmLooks.indexOf('rememberPrepared(laterUrls)'));
    expect(warmLooks).toContain('revealWhenFacesReady');
    expect(warmLooks).toContain('preloadGarmentUrls(frontUrls)');
    const later = warmLooks.slice(warmLooks.indexOf('rememberPrepared(laterUrls)'));
    expect(later).toContain('refreshPieceThumbs');
    expect(later).not.toContain('renderPiecesBar()');
  });

  test('crossfades the skeleton with the figure and collapses the tray without a hidden snap', () => {
    expect(outfitWidgetCss).toContain('.ow-figure{position:absolute;inset:0;transform-style:preserve-3d;will-change:transform,opacity;opacity:1;transition:opacity var(--ow-enter)');
    expect(outfitWidgetCss).toContain('.ow-tray-host{height:0;min-height:0!important;overflow:hidden');
    expect(outfitWidgetCss).toContain('.ow-tray-clip{overflow:hidden;min-height:0}');
    expect(widgetSource).toContain('animateTrayHeight');
    expect(outfitWidgetCss).not.toContain('.ow-tray-host[hidden]');
    expect(widgetSource).toContain('ow-tray-clip');
    expect(widgetSource).toContain('followScroll');
    expect(widgetSource).toContain('scrollTrayAboveSave');
    expect(widgetSource).toContain(".ow-face.ow-front");
    const revealTray = widgetSource.slice(widgetSource.indexOf('function revealTray'), widgetSource.indexOf('function openTrayFor'));
    expect(revealTray).toContain('scrollTrayAboveSave');
    expect(revealTray.indexOf('animateTrayHeight')).toBeLessThan(revealTray.indexOf('scrollTrayAboveSave'));
  });

  test('uses a multi-angle turntable crossfade stage with no procedural WebGL meshes', () => {
    expect(widgetSource).toContain('is-turntable');
    expect(widgetSource).toContain('ow-frame-prev');
    expect(widgetSource).toContain('activeDetentStep');
    expect(widgetSource).not.toContain('createOutfitStage3D');
    expect(outfitWidgetCss).toContain('.ow-root.is-turntable .ow-figure');
    expect(outfitWidgetCss).toContain('.ow-face.ow-billboard img.ow-frame-prev');
  });

  test('snaps 8-angle turntable spins to 45-degree frames', async () => {
    const { nearestDetent, releaseTarget } = await import('../src/outfit-widget/spin-physics');
    expect(nearestDetent(42, 45)).toBe(45);
    expect(nearestDetent(95, 45)).toBe(90);
    expect(releaseTarget(40, 20, 45)).toBe(45);
  });
});
