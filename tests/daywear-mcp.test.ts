import { describe, expect, test } from 'bun:test';
import { DAYWEAR_ORIGIN, DAYWEAR_RESOURCE, handleDaywearMcp } from '../server/daywear-mcp';
const call = async (method: string, params = {}) => {
  const response = await handleDaywearMcp(new Request('https://daywear.vercel.app/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }) }));
  return response.json();
};
describe('DayWear sidebar MCP', () => {
  test('negotiates the supported protocol and exposes tools and resources', async () => {
    const body = await call('initialize', { protocolVersion: '2025-11-25' });
    expect(body.result.protocolVersion).toBe('2025-11-25');
    expect(body.result.capabilities).toEqual({ tools: {}, resources: {} });
  });
  test('advertises the global entrypoint and read-only launch', async () => {
    const { result } = await call('tools/list');
    expect(result.tools).toHaveLength(1);
    expect(result.tools[0]._meta['openai/ui'].entrypoints).toEqual([{ type: 'global' }]);
    expect(result.tools[0]._meta.ui.resourceUri).toBe(DAYWEAR_RESOURCE);
    expect(result.tools[0].annotations.readOnlyHint).toBe(true);
  });
  test('serves a fullscreen app with only the DayWear iframe origin', async () => {
    const { result } = await call('resources/read', { uri: DAYWEAR_RESOURCE });
    const item = result.contents[0];
    expect(item.mimeType).toBe('text/html;profile=mcp-app');
    expect(item._meta.ui.csp.frameDomains).toEqual([DAYWEAR_ORIGIN]);
    expect(item.text).toContain('ui/initialize');
    expect(item.text).toContain('https://daywear.vercel.app/?embed=chatgpt');
    expect(item.text).not.toContain('/api/try-on');
  });
  test('opening needs no arguments and does not invoke a provider', async () => {
    const { result } = await call('tools/call', { name: 'open_daywear', arguments: {} });
    expect(result.structuredContent).toEqual({ appUrl: DAYWEAR_ORIGIN, privateAccountSignIn: true });
    expect(result.content[0].text).not.toContain('Demo changes last');
    expect(result.content[0].text).toContain('does not send wardrobe data to the chat');
  });
  test('rejects unknown resources, tools and arguments', async () => {
    expect((await call('resources/read', { uri: 'file:///private' })).error.code).toBe(-32002);
    expect((await call('tools/call', { name: 'generate' })).error.code).toBe(-32602);
    expect((await call('tools/call', { name: 'open_daywear', arguments: { prompt: 'generate' } })).error.code).toBe(-32602);
  });
  test('acknowledges notifications and rejects unexpected browser origins', async () => {
    const request = (origin: string) => new Request('https://daywear.vercel.app/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    expect((await handleDaywearMcp(request('https://chatgpt.com'))).status).toBe(202);
    expect((await handleDaywearMcp(request('https://example.com'))).status).toBe(403);
    expect((await handleDaywearMcp(new Request('https://daywear.vercel.app/api/mcp'))).status).toBe(405);
  });
});
