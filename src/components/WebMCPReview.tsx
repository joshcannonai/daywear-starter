import { useState } from 'react';
import { browserToolContext } from '../lib/webmcp-runtime';

export default function WebMCPReview() {
  const [tools, setTools] = useState<string[]>([]);
  const [name, setName] = useState('daywear_get_current_fit');
  const [input, setInput] = useState('{}');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const execute = async (listOnly: boolean) => {
    setBusy(true);
    try {
      const context = browserToolContext();
      if (!context) throw new Error('WebMCP is unavailable in this browser.');
      const registered = await context.getTools(); setTools(registered.map(tool => tool.name));
      if (listOnly) setResult(JSON.stringify({ registered: registered.map(tool => tool.name) }, null, 2));
      else {
        const tool = registered.find(tool => tool.name === name);
        if (!tool) throw new Error('Choose a registered tool.');
        const value = JSON.parse(input);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Inputs must be a JSON object.');
        setResult(await context.executeTool(tool, value));
      }
    } catch (failure) { setResult(failure instanceof Error ? failure.message : 'Tool execution failed.'); }
    finally { setBusy(false); }
  };
  return <details open style={{position:'fixed',right:12,bottom:12,zIndex:9999,width:'min(380px,calc(100vw - 24px))',maxHeight:'70vh',overflow:'auto',padding:16,background:'#fff',color:'#17191d',border:'1px solid #8a929f',borderRadius:12,boxShadow:'0 8px 40px #0003'}}><summary>Developer WebMCP review</summary><p>Uses the open workspace through the registered WebMCP API. Development only.</p><button type="button" className="button" disabled={busy} onClick={()=>void execute(true)}>List page tools</button><label>Page tool<select aria-label="Page tool" value={name} onChange={event=>setName(event.target.value)}>{[...new Set([name,...tools])].map(tool=><option key={tool}>{tool}</option>)}</select></label><label>Tool input<textarea aria-label="Tool input" rows={3} value={input} onChange={event=>setInput(event.target.value)}/></label><button type="button" className="button" disabled={busy} onClick={()=>void execute(false)}>Run page tool</button><pre aria-label="Tool result" style={{whiteSpace:'pre-wrap',wordBreak:'break-word'}}>{result}</pre></details>;
}
