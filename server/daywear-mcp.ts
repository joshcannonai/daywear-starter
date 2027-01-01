import { daywearHostWebMcpRuntime } from './webmcp-host-runtime.js';
import { outfitWidgetRuntime } from './outfit-widget-runtime.js';
import {
  executePlatformTool,
  isPlatformTool,
  platformMcpTools,
  validatePlatformToolArgs,
} from '../platform/mcp-tools.js';
import type { WidgetLook } from '../platform/outfit-widget-data.js';
import type { DaywearPlatformService } from '../platform/service.js';
import { authErrorResponse, type VercelAuthResult } from '../platform/vercel-auth.js';
/** Public, stateless MCP surface. Opening DayWear never starts generation. */
export const DAYWEAR_ORIGIN = 'https://daywear.vercel.app';
export const BROWSER_SIGNIN_ORIGIN =
  process.env.DAYWEAR_SIGNIN_ORIGIN?.trim() ||
  (process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim()
    ? `https://${process.env.VITE_FIREBASE_AUTH_DOMAIN.trim().replace(/^https?:\/\//, '')}`
    : 'https://your-firebase-project.firebaseapp.com');
export const DAYWEAR_RESOURCE = 'ui://daywear/wardrobe-v1';
const mimeType = 'text/html;profile=mcp-app';
const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const icon = { src: `${DAYWEAR_ORIGIN}/brand/daywear-app-icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] };
const resourceMeta = {
  ui: { csp: { frameDomains: [DAYWEAR_ORIGIN], connectDomains: [], resourceDomains: [] }, prefersBorder: false },
  'openai/ui': { preferredDisplayMode: 'fullscreen', availableDisplayModes: ['fullscreen'] },
  'openai/widgetDescription': 'DayWear wardrobe and outfit workspace. Sign in to your DayWear account for a private wardrobe and saved fits across devices. The launcher does not expose wardrobe data to the chat.',
  'openai/widgetCSP': { frame_domains: [DAYWEAR_ORIGIN], connect_domains: [], resource_domains: [], redirect_domains: [BROWSER_SIGNIN_ORIGIN] },
};
export const daywearTool = {
  name: 'open_daywear', title: 'DayWear',
  description: 'Open the DayWear wardrobe workspace to browse clothing, compose an outfit, and explicitly request a preview. Opening it does not generate images or access personal files.',
  icons: [icon],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: {
    ui: { resourceUri: DAYWEAR_RESOURCE },
    'openai/ui': { entrypoints: [{ type: 'global' }] },
    'openai/outputTemplate': DAYWEAR_RESOURCE,
  },
};
const resource = { uri: DAYWEAR_RESOURCE, name: 'daywear-wardrobe', title: 'DayWear', mimeType, _meta: resourceMeta };

export const OUTFIT_WIDGET_RESOURCE = 'ui://daywear/outfit-widget-v1';
/** Tool-result `_meta` key carrying the model-hidden widget payload. */
export const OUTFIT_WIDGET_META_KEY = 'daywear/outfitWidget';
export const OUTFIT_WIDGET_TOOLS = ['suggest_outfits', 'render_outfit'] as const;

/** Image origins the outfit widget may load: the app itself and Supabase Storage. */
export function outfitWidgetResourceDomains(env: Record<string, string | undefined> = process.env): string[] {
  let supabaseOrigin = 'https://*.supabase.co';
  const configured = env.SUPABASE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'https:') supabaseOrigin = url.origin;
    } catch {
      // Keep the Supabase wildcard when the configured URL is malformed.
    }
  }
  return [DAYWEAR_ORIGIN, supabaseOrigin];
}

export function outfitWidgetResourceMeta(env: Record<string, string | undefined> = process.env) {
  const resourceDomains = outfitWidgetResourceDomains(env);
  return {
    ui: { csp: { connectDomains: [], resourceDomains }, prefersBorder: true },
    'openai/widgetDescription': 'Interactive DayWear outfit: drag to spin the stacked fit, tap a piece for weather-ranked swaps from the owner closet, and save the result.',
    'openai/widgetPrefersBorder': true,
    'openai/widgetDomain': DAYWEAR_ORIGIN,
    'openai/widgetCSP': { connect_domains: [], resource_domains: resourceDomains },
  };
}

export const outfitWidgetHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DayWear outfit</title><style>html,body{margin:0;background:transparent}body{padding:12px}</style></head><body><div id="root"></div><script>${outfitWidgetRuntime}</script></body></html>`;

const outfitWidgetToolMeta = {
  ui: { resourceUri: OUTFIT_WIDGET_RESOURCE },
  'openai/outputTemplate': OUTFIT_WIDGET_RESOURCE,
  'openai/widgetAccessible': true,
  'openai/toolInvocation/invoking': 'Styling your fit…',
  'openai/toolInvocation/invoked': 'Fit ready',
};

/** Attaches the outfit widget template to suggest_outfits and render_outfit. */
export function withOutfitWidgetMeta<T extends { name: string; _meta?: Record<string, unknown> }>(tool: T): T {
  if (!(OUTFIT_WIDGET_TOOLS as readonly string[]).includes(tool.name)) return tool;
  return { ...tool, _meta: { ...(tool._meta ?? {}), ...outfitWidgetToolMeta } };
}

type ToolArgs = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

async function buildOutfitWidgetForTool(
  platform: DaywearPlatformService,
  accountId: string,
  name: string,
  args: ToolArgs,
  toolResult: unknown,
) {
  const result = (toolResult ?? {}) as Record<string, unknown>;
  const weather = (args.weather && typeof args.weather === 'object' ? args.weather : undefined) as Parameters<DaywearPlatformService['buildOutfitWidget']>[1]['weather'];
  let looks: WidgetLook[] = [];
  let occasion = str(args.occasion);
  let place = str(args.place);
  if (name === 'suggest_outfits') {
    const suggestions = Array.isArray(result.suggestions) ? (result.suggestions as Record<string, unknown>[]) : [];
    looks = suggestions.map((s, i) => ({
      title: str(s.name) ?? `Look ${i + 1}`,
      item_ids: Array.isArray(s.itemIds) ? (s.itemIds as unknown[]).filter((id): id is string => typeof id === 'string') : [],
      ...(str(s.open_url) ? { open_url: str(s.open_url) } : {}),
      ...(str(s.rationale) ? { rationale: str(s.rationale) } : {}),
    }));
  } else {
    let itemIds = Array.isArray(args.item_ids) ? (args.item_ids as unknown[]).filter((id): id is string => typeof id === 'string') : [];
    let title = str(args.title) ?? 'DayWear Fit';
    if (str(args.outfit_id)) {
      const { outfit } = await platform.getOutfit(accountId, String(args.outfit_id));
      itemIds = outfit.itemIds;
      title = str(args.title) ?? outfit.name;
      occasion ??= outfit.context?.occasion?.[0];
      place ??= outfit.context?.place;
    }
    looks = [{ title, item_ids: itemIds, ...(str(result.open_url) ? { open_url: str(result.open_url) } : {}) }];
  }
  return platform.buildOutfitWidget(accountId, { looks, occasion, place, weather });
}


// The outer MCP App completes the host handshake. The existing product runs in
// the declared nested frame, with its normal upload and explicit Generate UX.
export const daywearHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DayWear</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#f7f6f2}iframe{display:block;border:0;width:100%;height:100vh;height:100dvh}</style></head><body><iframe title="DayWear wardrobe" allow="camera; clipboard-write; tools" src="${DAYWEAR_ORIGIN}/?embed=chatgpt"></iframe><script>
(() => {
  const send = message => window.parent.postMessage(message, '*');
  const frame = document.querySelector('iframe');
  const pending = new Map();
  const reply = (requestId, opened) => frame.contentWindow.postMessage({type:'daywear:browser-open-result',requestId,opened}, '${DAYWEAR_ORIGIN}');
  window.addEventListener('message', event => {
    if(event.source === frame.contentWindow && event.origin === '${DAYWEAR_ORIGIN}' && event.data?.type === 'daywear:open-browser-signin') {
      const {requestId,url} = event.data;
      if(typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(requestId) || typeof url !== 'string' || url.length > 300) return;
      try {
        const target = new URL(url);
        if(target.origin !== '${BROWSER_SIGNIN_ORIGIN}' || target.pathname !== '/daywear-sign-in/' || target.search !== '?browser-sign-in=1' || !/^#challenge=[A-Za-z0-9_-]{43}&started=[0-9]{13}$/.test(target.hash) || target.username || target.password) throw new Error('Invalid browser destination');
        if(window.openai?.openExternal) {
          Promise.resolve(window.openai.openExternal({href:target.href,redirectUrl:false})).then(()=>reply(requestId,true),()=>reply(requestId,false));
        } else {
          const id = 'daywear-browser-' + requestId;
          if(pending.has(id) || pending.size >= 3) return reply(requestId,false);
          const timer = setTimeout(()=>{pending.delete(id);reply(requestId,false);},7000);
          pending.set(id,{requestId,timer});
          send({jsonrpc:'2.0',id,method:'ui/open-link',params:{url:target.href}});
        }
      } catch { reply(requestId,false); }
      return;
    }
    if(event.source !== window.parent || !event.data || event.data.jsonrpc !== '2.0') return;
    const message = event.data;
    const opening = pending.get(message.id);
    if(opening) {clearTimeout(opening.timer);pending.delete(message.id);reply(opening.requestId,!message.error && message.result?.isError !== true && Boolean(message.result));return;}
    if(message.id === 'daywear-init' && message.result) send({jsonrpc:'2.0',method:'ui/notifications/initialized',params:{}});
    if(message.method === 'ui/resource-teardown' && message.id !== undefined) send({jsonrpc:'2.0',id:message.id,result:{}});
  });
  send({jsonrpc:'2.0',id:'daywear-init',method:'ui/initialize',params:{protocolVersion:'2026-01-26',appInfo:{name:'DayWear',version:'1.0.0'},appCapabilities:{availableDisplayModes:['fullscreen']}}});
})();
</script><script>${daywearHostWebMcpRuntime}</script></body></html>`;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const error = (id: unknown, code: number, message: string, status = 200) => json({ jsonrpc: '2.0', id, error: { code, message } }, status);
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export async function handleDaywearMcp(request: Request): Promise<Response> {
  // No SSE or session state is required for this read-only, immediate endpoint.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const origin = request.headers.get('Origin');
  if (origin && !['https://chatgpt.com', 'https://chat.openai.com', DAYWEAR_ORIGIN].includes(origin)) return new Response('Forbidden origin', { status: 403 });
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return new Response('Expected application/json', { status: 415 });
  const requestedVersion = request.headers.get('MCP-Protocol-Version');
  if (requestedVersion && !versions.includes(requestedVersion)) return error(null, -32600, 'Unsupported MCP protocol version', 400);
  const text = await request.text();
  if (text.length > 32_768) return new Response('Request too large', { status: 413 });
  let message: unknown;
  try { message = JSON.parse(text); } catch { return error(null, -32700, 'Parse error', 400); }
  if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || (message.id !== undefined && typeof message.id !== 'string' && typeof message.id !== 'number')) return error(null, -32600, 'Invalid Request', 400);
  if (message.id === undefined) return new Response(null, { status: 202 });
  const id = message.id;
  if (message.params !== undefined && !record(message.params)) return error(id, -32602, 'Invalid params');
  const params = record(message.params) ? message.params : {};
  let result: unknown;
  switch (message.method) {
    case 'initialize':
      result = { protocolVersion: versions.includes(String(params.protocolVersion)) ? params.protocolVersion : versions[0], capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'daywear', title: 'DayWear', version: '1.0.0', icons: [icon] }, instructions: 'DayWear opens a wardrobe workspace. Sign in inside the app for private cloud sync. Opening the app does not access wardrobe data in the chat or generate images. Generation requires a separately configured provider and an explicit user action in the app.' };
      break;
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools: [daywearTool] }; break;
    case 'resources/list': result = { resources: [resource] }; break;
    case 'resources/templates/list': result = { resourceTemplates: [] }; break;
    case 'resources/read':
      if (params.uri !== DAYWEAR_RESOURCE) return error(id, -32002, 'Resource not found');
      result = { contents: [{ uri: DAYWEAR_RESOURCE, mimeType, text: daywearHtml, _meta: resourceMeta }] };
      break;
    case 'tools/call':
      if (params.name !== daywearTool.name) return error(id, -32602, 'Unknown tool');
      if (params.arguments !== undefined && (!record(params.arguments) || Object.keys(params.arguments).length > 0)) return error(id, -32602, 'open_daywear takes no arguments');
      result = { content: [{ type: 'text', text: 'DayWear is open. Sign in inside the workspace to browse your private wardrobe, compose combinations and revisit saved fits across devices. Opening it does not send wardrobe data to the chat or generate images.' }], structuredContent: { appUrl: DAYWEAR_ORIGIN, privateAccountSignIn: true } };
      break;
    default: return error(id, -32601, 'Method not found');
  }
  return json({ jsonrpc: '2.0', id, result });
}

export function createDaywearMcpHandler(options: {
  platform: DaywearPlatformService;
  accountId?: string;
  includeOpenDaywear?: boolean;
  allowedOrigins?: string[];
  authorize?: (request: Request) => Promise<VercelAuthResult>;
}) {
  const accountId = options.accountId ?? 'owner-local';
  const includeOpen = options.includeOpenDaywear ?? true;
  const tools = includeOpen
    ? [daywearTool, ...platformMcpTools.map(tool => withOutfitWidgetMeta(tool))]
    : [...platformMcpTools];
  const widgetMeta = outfitWidgetResourceMeta();
  const outfitWidgetResource = { uri: OUTFIT_WIDGET_RESOURCE, name: 'daywear-outfit-widget', title: 'DayWear outfit', mimeType, _meta: widgetMeta };
  const allowedOrigins = options.allowedOrigins ?? [
    'https://chatgpt.com',
    'https://chat.openai.com',
    DAYWEAR_ORIGIN,
    'http://127.0.0.1:5176',
    'http://localhost:5176',
  ];

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin && !allowedOrigins.includes(origin)) {
      return new Response('Forbidden origin', {
        status: 403,
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          Vary: 'Origin',
        },
      });
    }

    const baseHeaders = new Headers({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Origin',
    });
    if (origin) {
      baseHeaders.set('Access-Control-Allow-Origin', origin);
    }

    if (request.method === 'OPTIONS') {
      if (!origin) {
        return new Response('Forbidden origin', { status: 403, headers: baseHeaders });
      }
      baseHeaders.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      baseHeaders.set(
        'Access-Control-Allow-Headers',
        'Authorization, X-Daywear-Api-Key, Content-Type, MCP-Protocol-Version',
      );
      baseHeaders.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers: baseHeaders });
    }

    let resolvedAccountId = accountId;
    if (options.authorize) {
      const auth = await options.authorize(request);
      if (!auth.ok) {
        return authErrorResponse(auth, {
          includeWwwAuthenticate: true,
          corsHeaders: baseHeaders,
        });
      }
      resolvedAccountId = auth.accountId;
    }

    const respondJson = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: baseHeaders });
    const respondError = (id: unknown, code: number, message: string, status = 200) =>
      respondJson({ jsonrpc: '2.0', id, error: { code, message } }, status);

    if (request.method !== 'POST') {
      const headers = new Headers(baseHeaders);
      headers.set('Allow', 'POST, OPTIONS');
      return new Response(null, { status: 405, headers });
    }
    if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
      return new Response('Expected application/json', { status: 415, headers: baseHeaders });
    }
    const requestedVersion = request.headers.get('MCP-Protocol-Version');
    if (requestedVersion && !versions.includes(requestedVersion)) {
      return respondError(null, -32600, 'Unsupported MCP protocol version', 400);
    }
    const text = await request.text();
    if (text.length > 262_144) {
      return new Response('Request too large', { status: 413, headers: baseHeaders });
    }
    let message: unknown;
    try { message = JSON.parse(text); } catch { return respondError(null, -32700, 'Parse error', 400); }
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || (message.id !== undefined && typeof message.id !== 'string' && typeof message.id !== 'number')) {
      return respondError(null, -32600, 'Invalid Request', 400);
    }
    if (message.id === undefined) return new Response(null, { status: 202, headers: baseHeaders });
    const id = message.id;
    if (message.params !== undefined && !record(message.params)) return respondError(id, -32602, 'Invalid params');
    const params = record(message.params) ? message.params : {};

    switch (message.method) {
      case 'initialize':
        return respondJson({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: versions.includes(String(params.protocolVersion)) ? params.protocolVersion : versions[0],
            capabilities: { tools: {}, resources: includeOpen ? {} : undefined },
            serverInfo: { name: 'daywear-platform', title: 'DayWear Platform', version: '1.0.0', icons: [icon] },
            instructions: 'DayWear dual-surface wardrobe MCP server. Read wardrobe index, search items, compose/save/render outfits, build pack lists, analyze closet gaps, and score candidate products. Owner-confirmed fields are protected; agents never delete pieces or auto-purchase.',
          },
        });
      case 'ping':
        return respondJson({ jsonrpc: '2.0', id, result: {} });
      case 'tools/list':
        return respondJson({ jsonrpc: '2.0', id, result: { tools } });
      case 'resources/list':
        return respondJson({ jsonrpc: '2.0', id, result: { resources: includeOpen ? [resource, outfitWidgetResource] : [] } });
      case 'resources/templates/list':
        return respondJson({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
      case 'resources/read':
        if (includeOpen && params.uri === DAYWEAR_RESOURCE) {
          return respondJson({ jsonrpc: '2.0', id, result: { contents: [{ uri: DAYWEAR_RESOURCE, mimeType, text: daywearHtml, _meta: resourceMeta }] } });
        }
        if (includeOpen && params.uri === OUTFIT_WIDGET_RESOURCE) {
          return respondJson({ jsonrpc: '2.0', id, result: { contents: [{ uri: OUTFIT_WIDGET_RESOURCE, mimeType, text: outfitWidgetHtml, _meta: widgetMeta }] } });
        }
        return respondError(id, -32002, 'Resource not found');
      case 'tools/call': {
        const name = String(params.name ?? '');
        if (includeOpen && name === daywearTool.name) {
          if (params.arguments !== undefined && (!record(params.arguments) || Object.keys(params.arguments).length > 0)) {
            return respondError(id, -32602, 'open_daywear takes no arguments');
          }
          return respondJson({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: 'DayWear is open. Browse your wardrobe, compose fits, and review agent suggestions.' }],
              structuredContent: { appUrl: DAYWEAR_ORIGIN, privateAccountSignIn: true },
            },
          });
        }
        if (!isPlatformTool(name)) return respondError(id, -32602, 'Unknown tool');
        try {
          validatePlatformToolArgs(name, params.arguments ?? {});
        } catch (err) {
          return respondError(id, -32602, err instanceof Error ? err.message : 'Invalid arguments');
        }
        try {
          const toolResult = await executePlatformTool(
            options.platform,
            resolvedAccountId,
            name,
            params.arguments ?? {},
            'agent:local-mcp',
          );
          let widgetPayload: unknown = null;
          if (includeOpen && (OUTFIT_WIDGET_TOOLS as readonly string[]).includes(name)) {
            try {
              widgetPayload = await buildOutfitWidgetForTool(
                options.platform,
                resolvedAccountId,
                name,
                (params.arguments ?? {}) as ToolArgs,
                toolResult,
              );
            } catch {
              // The PNG and open_url result stays usable without the widget.
              widgetPayload = null;
            }
          }
          return respondJson({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(toolResult) }],
              structuredContent: toolResult,
              ...(widgetPayload ? { _meta: { [OUTFIT_WIDGET_META_KEY]: widgetPayload } } : {}),
            },
          });
        } catch (err) {
          return respondJson({
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: err instanceof Error ? err.message : 'Tool call failed.' }],
            },
          });
        }
      }
      default:
        return respondError(id, -32601, 'Method not found');
    }
  };
}
