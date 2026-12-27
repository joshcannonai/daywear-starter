// Run without Vercel cookies or protection-bypass credentials.
const origin = new URL(process.argv[2] || 'https://daywear.vercel.app').origin;
const failures = [];
async function check(name, path, options, verify) {
  try {
    const response = await fetch(origin + path, { ...options, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status !== 200) {
      const location = response.headers.get('location');
      throw new Error(`HTTP ${response.status}${location ? ` redirecting to ${new URL(location, origin).host}` : ''}`);
    }
    await verify(response);
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
await check('production app shell', '/?embed=chatgpt', {}, async response => {
  if (!(await response.text()).includes('id="root"')) throw new Error('DayWear app shell is missing.');
});
for (const [method, params, verify] of [
  ['initialize', { protocolVersion: '2025-11-25' }, result => Boolean(result?.serverInfo?.name === 'daywear')],
  ['tools/call', { name: 'open_daywear', arguments: {} }, result => result?.structuredContent?.privateAccountSignIn === true],
  ['resources/read', { uri: 'ui://daywear/wardrobe-v1' }, result => result?.contents?.some(item => item.text?.includes('https://daywear.vercel.app/?embed=chatgpt') && item.text.includes('ui/open-link') && item.text.includes('daywear:open-browser-signin') && (item._meta?.['openai/widgetCSP']?.redirect_domains?.length ?? 0) > 0)],
]) {
  await check(`sidebar ${method}`, '/api/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, async response => {
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Expected MCP JSON, received another page.');
    if (!verify((await response.json()).result)) throw new Error('Expected DayWear MCP result is missing.');
  });
}
process.exitCode = failures.length ? 1 : 0;
