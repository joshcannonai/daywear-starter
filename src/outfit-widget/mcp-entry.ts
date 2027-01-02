// Entry for the ui://daywear/outfit-widget-v1 MCP App resource. Bundled inline by
// scripts/build-outfit-widget.ts. Reads the tool result through the MCP Apps
// postMessage bridge and the ChatGPT window.openai compatibility globals.
import { type OutfitWidgetPayload, parseOutfitWidgetPayload } from '../../platform/outfit-widget-data';
import { type OutfitWidgetHandle, mountOutfitWidget } from './widget';

export const OUTFIT_WIDGET_META_KEY = 'daywear/outfitWidget';

interface OpenAiGlobals {
  toolOutput?: unknown;
  toolResponseMetadata?: Record<string, unknown> | null;
  callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  openExternal?: (options: { href: string }) => unknown;
  notifyIntrinsicHeight?: (height: number) => unknown;
}

declare global {
  interface Window {
    openai?: OpenAiGlobals;
  }
}

type JsonRpcMessage = { jsonrpc: '2.0'; id?: string | number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };

function payloadFromToolResult(result: { structuredContent?: unknown; _meta?: unknown } | null | undefined): OutfitWidgetPayload | null {
  if (!result) return null;
  const meta = result._meta as Record<string, unknown> | undefined;
  const structured = result.structuredContent as Record<string, unknown> | undefined;
  return parseOutfitWidgetPayload(meta?.[OUTFIT_WIDGET_META_KEY]) ?? parseOutfitWidgetPayload(structured?.outfit_widget);
}

function start() {
  const rootEl = document.getElementById('root') ?? document.body.appendChild(document.createElement('div'));
  if (!rootEl.childElementCount) {
    rootEl.innerHTML = '<div class="ow-boot" role="status" aria-live="polite" style="font:14px/1.45 DM Sans,system-ui,sans-serif;color:#57534e;padding:16px"><div style="height:22px;width:58%;border-radius:10px;background:#ece8df;margin-bottom:10px"></div><div style="height:min(64vh,420px);border-radius:24px;background:#f1efe9"></div><p style="margin:12px 0 0">Loading your fit…</p></div>';
  }
  const inHost = window.parent !== window;
  let handle: OutfitWidgetHandle | null = null;
  let bridgeReady = false;
  let nextId = 1;
  const pending = new Map<string | number, { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: number }>();

  const send = (message: JsonRpcMessage) => {
    if (inHost) window.parent.postMessage(message, '*');
  };
  const request = (method: string, params: Record<string, unknown>, timeoutMs = 20_000) =>
    new Promise<unknown>((resolve, reject) => {
      const id = `daywear-outfit-${nextId++}`;
      const timer = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error('The host did not respond.'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      send({ jsonrpc: '2.0', id, method, params });
    });

  const callTool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (window.openai?.callTool) return ((await window.openai.callTool(name, args)) ?? {}) as Record<string, unknown>;
    if (!bridgeReady) throw new Error('Saving is unavailable in this host.');
    return ((await request('tools/call', { name, arguments: args })) ?? {}) as Record<string, unknown>;
  };

  const openLink = (href: string) => {
    if (window.openai?.openExternal) void window.openai.openExternal({ href });
    else if (bridgeReady) void request('ui/open-link', { url: href }).catch(() => undefined);
    else window.open(href, '_blank', 'noopener');
  };

  const render = (payload: OutfitWidgetPayload | null) => {
    if (!payload) return;
    if (handle) {
      handle.update(payload);
      return;
    }
    handle = mountOutfitWidget(rootEl, {
      payload,
      onOpenLink: openLink,
      onSave: async ({ item_ids, title }) => {
        const args: Record<string, unknown> = {
          name: title,
          itemIds: item_ids,
          layout: 'stacked',
          status: 'saved',
          created_by: 'owner:outfit-widget',
        };
        const context: Record<string, unknown> = {};
        if (payload.occasion) context.occasion = [payload.occasion];
        if (payload.place) context.place = payload.place;
        if (Object.keys(context).length) args.context = context;
        const result = await callTool('create_outfit', args);
        if (result.isError) return { ok: false, message: 'DayWear could not save this outfit.' };
        return { ok: true, message: 'Saved to DayWear' };
      },
    });
  };

  const readOpenAiGlobals = () => {
    const openai = window.openai;
    if (!openai) return;
    render(payloadFromToolResult({ structuredContent: openai.toolOutput, _meta: openai.toolResponseMetadata ?? undefined }));
  };

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    const message = event.data as JsonRpcMessage;
    if (!message || message.jsonrpc !== '2.0') return;
    if (message.id !== undefined && pending.has(message.id) && !message.method) {
      const entry = pending.get(message.id)!;
      pending.delete(message.id);
      window.clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message || 'Host request failed.'));
      else entry.resolve(message.result);
      return;
    }
    switch (message.method) {
      case 'ui/notifications/tool-result':
        render(payloadFromToolResult(message.params as { structuredContent?: unknown; _meta?: unknown }));
        break;
      case 'ui/resource-teardown':
        if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, result: {} });
        handle?.destroy();
        handle = null;
        break;
      case 'ping':
        if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, result: {} });
        break;
      default:
        break;
    }
  });
  window.addEventListener('openai:set_globals', readOpenAiGlobals, { passive: true });

  if (inHost) {
    request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'DayWear Outfit', version: '1.0.0' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    })
      .then(() => {
        bridgeReady = true;
        send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
      })
      .catch(() => undefined);
  }

  let lastHeight = 0;
  const reportSize = () => {
    const height = Math.ceil(document.documentElement.scrollHeight);
    if (height === lastHeight) return;
    lastHeight = height;
    send({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: document.documentElement.clientWidth, height } });
    window.openai?.notifyIntrinsicHeight?.(height);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(reportSize).observe(document.body);

  readOpenAiGlobals();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
