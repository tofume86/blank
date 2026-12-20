/* Optional stdio MCP server for test-only AI integration.
   It does not open ports or modify the app; it shells out to the CLI. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ENTRY } from './util.mjs';

function cliJsonCall(cmd, args = [], flags = {}) {
  const argv = [ENTRY, cmd, ...args.map(String)];
  for (const [k, v] of Object.entries(flags)) {
    if (v === undefined || v === false || v === null) continue;
    argv.push('--' + k);
    if (v !== true) argv.push(String(v));
  }
  argv.push('--json');
  const r = spawnSync(process.execPath, argv, {
    encoding: 'utf8', cwd: process.cwd(), windowsHide: true, timeout: 180000, maxBuffer: 20 * 1024 * 1024,
  });
  const stdout = (r.stdout || '').trim();
  let json;
  try { json = JSON.parse(stdout); } catch {}
  return { status: r.status == null ? -1 : r.status, stdout, stderr: (r.stderr || '').trim(), json, error: r.error };
}

async function runMcpServer() {
  const schema = (properties, required = []) => ({ type: 'object', properties: properties || {}, required });
  const tools = [
    { name: 'aidebug_status', description: 'Get ai-debug session status, current page URL/title/viewport and runtime issue counts.', inputSchema: schema({}) },
    { name: 'aidebug_snapshot', description: 'Get compact UI map with refs (e1, e2...). Supports limit, offset, within ref, role filter, inView, full, maxText, filter.', inputSchema: schema({
      limit: { type: 'number' }, offset: { type: 'number' }, within: { type: 'string' }, role: { type: 'string' },
      full: { type: 'boolean' }, maxText: { type: 'number' }, filter: { type: 'string' }, inView: { type: 'boolean' },
    }) },
    { name: 'aidebug_find', description: 'Filter snapshot by visible text.', inputSchema: schema({ text: { type: 'string' } }, ['text']) },
    { name: 'aidebug_click', description: 'Click an element by ref eN, css=selector, text=... or visible text. Optionally return a new snapshot.', inputSchema: schema({
      target: { type: 'string' }, snap: { type: 'boolean' }, touch: { type: 'boolean' }, nth: { type: 'number' }, wait: { type: 'number' },
    }, ['target']) },
    { name: 'aidebug_fill', description: 'Fill an input/textarea by ref or selector.', inputSchema: schema({ target: { type: 'string' }, text: { type: 'string' }, append: { type: 'boolean' } }, ['target', 'text']) },
    { name: 'aidebug_press', description: 'Press a key (Enter, Tab, Escape, ArrowDown, ... or one character).', inputSchema: schema({ key: { type: 'string' } }, ['key']) },
    { name: 'aidebug_eval', description: 'Evaluate JavaScript in the page and return the result.', inputSchema: schema({ code: { type: 'string' } }, ['code']) },
    { name: 'aidebug_navigate', description: 'Navigate to URL or path relative to current page.', inputSchema: schema({ url: { type: 'string' } }, ['url']) },
    { name: 'aidebug_screenshot', description: 'Capture a screenshot, optionally full page, element by ref, or annotated with refs. Returns file path and image.', inputSchema: schema({
      path: { type: 'string' }, full: { type: 'boolean' }, ref: { type: 'string' }, annotate: { type: 'boolean' },
    }) },
    { name: 'aidebug_audit', description: 'Run page audit: broken images/links, overflow, clipped text, tap targets, labels, contrast, keyboard focus, duplicate ids, runtime errors.', inputSchema: schema({
      bothThemes: { type: 'boolean' }, noLinks: { type: 'boolean' },
    }) },
    { name: 'aidebug_perf', description: 'Collect performance snapshot: FCP/LCP/CLS, long tasks, main-thread/script/layout time, heap, DOM, resources.', inputSchema: schema({}) },
    { name: 'aidebug_errors', description: 'List runtime console/exception/network errors.', inputSchema: schema({ limit: { type: 'number' }, clear: { type: 'boolean' }, sinceMark: { type: 'boolean' } }) },
    { name: 'aidebug_storage', description: 'Inspect or modify localStorage/sessionStorage: dump, get, set, remove, clear.', inputSchema: schema({
      action: { type: 'string' }, key: { type: 'string' }, value: { type: 'string' }, session: { type: 'boolean' },
    }, ['action']) },
    { name: 'aidebug_run', description: 'Run a JSON scenario file and return pass/fail report.', inputSchema: schema({
      file: { type: 'string' }, keepGoing: { type: 'boolean' }, junit: { type: 'boolean' },
    }, ['file']) },
    { name: 'aidebug_bugtest', description: 'Run bugtest: crawl, fuzz (seeded), props (property JSON) or report latest.', inputSchema: schema({
      mode: { type: 'string' }, file: { type: 'string' }, seed: { type: 'number' }, steps: { type: 'number' },
      coverage: { type: 'boolean' }, maxPages: { type: 'number' }, strict: { type: 'boolean' },
    }, ['mode']) },
  ];

  function callTool(name, a) {
    a = a || {};
    let r;
    let args = [];
    const flags = {};
    if (name === 'aidebug_status') r = cliJsonCall('status');
    else if (name === 'aidebug_snapshot') {
      for (const k of ['limit', 'offset', 'within', 'role', 'maxText', 'filter']) if (a[k] !== undefined) flags[k === 'maxText' ? 'max-text' : k] = a[k];
      for (const k of ['full', 'inView']) if (a[k]) flags[k === 'inView' ? 'in-view' : k] = true;
      r = cliJsonCall('snapshot', [], flags);
    } else if (name === 'aidebug_find') r = cliJsonCall('find', [a.text], {});
    else if (name === 'aidebug_click') {
      for (const k of ['snap', 'touch', 'nth', 'wait']) if (a[k] !== undefined) flags[k] = a[k];
      r = cliJsonCall('click', [a.target], flags);
    } else if (name === 'aidebug_fill') {
      if (a.append) flags.append = true;
      r = cliJsonCall('fill', [a.target, a.text], flags);
    } else if (name === 'aidebug_press') r = cliJsonCall('press', [a.key], {});
    else if (name === 'aidebug_eval') r = cliJsonCall('eval', [a.code], {});
    else if (name === 'aidebug_navigate') r = cliJsonCall('goto', [a.url], {});
    else if (name === 'aidebug_screenshot') {
      const args2 = [];
      if (a.path) args2.push(a.path);
      for (const k of ['full', 'ref', 'annotate']) if (a[k] !== undefined) flags[k] = a[k];
      r = cliJsonCall('screenshot', args2, flags);
      if (r.json && r.json.path) {
        try {
          const b64 = fs.readFileSync(r.json.path).toString('base64');
          return { content: [{ type: 'text', text: JSON.stringify(r.json, null, 2) }, { type: 'image', data: b64, mimeType: 'image/png' }], isError: false };
        } catch {}
      }
    } else if (name === 'aidebug_audit') {
      if (a.bothThemes) flags['both-themes'] = true;
      if (a.noLinks) flags['no-links'] = true;
      r = cliJsonCall('audit', [], flags);
    } else if (name === 'aidebug_perf') r = cliJsonCall('perf', [], {});
    else if (name === 'aidebug_errors') {
      if (a.limit !== undefined) flags.limit = a.limit;
      if (a.clear) flags.clear = true;
      if (a.sinceMark) flags['since-mark'] = true;
      r = cliJsonCall('errors', [], flags);
    } else if (name === 'aidebug_storage') {
      if (a.action === 'dump' || a.action === 'clear') {
        args = [a.action, ...(a.action === 'clear' && a.value === 'all' ? ['all'] : [])];
      } else {
        args = [a.action, a.key, ...(a.value !== undefined ? [a.value] : [])];
      }
      if (a.session) flags.session = true;
      r = cliJsonCall('storage', args, flags);
    } else if (name === 'aidebug_run') {
      if (a.keepGoing) flags['keep-going'] = true;
      if (a.junit) flags.junit = true;
      r = cliJsonCall('run', [a.file], flags);
    } else if (name === 'aidebug_bugtest') {
      const sub = String(a.mode || 'report');
      args = ['bugtest', sub];
      if (sub === 'props' || sub === 'report') { if (a.file) args.push(a.file); }
      for (const k of ['seed', 'steps', 'strict', 'coverage']) if (a[k] !== undefined) flags[k] = a[k];
      if (a.maxPages !== undefined) flags['max-pages'] = a.maxPages;
      r = cliJsonCall(args[0], args.slice(1), flags);
    } else {
      throw new Error('unknown tool: ' + name);
    }
    if (!r) throw new Error('tool failed: ' + name);
    let text = r.json !== undefined ? JSON.stringify(r.json, null, 2) : (r.stdout || r.stderr || ('exit ' + r.status));
    if (r.status !== 0 && r.stderr) text += '\n' + r.stderr;
    return { content: [{ type: 'text', text }], isError: r.status !== 0 };
  }

  let buffer = '';
  process.stdin.setEncoding('utf8');
  const send = (obj) => { try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch {} };
  const handle = async (msg) => {
    if (!msg || typeof msg !== 'object') return;
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id');
    const reply = (result) => { if (hasId) send({ jsonrpc: '2.0', id: msg.id, result }); };
    const fail = (code, message) => { if (hasId) send({ jsonrpc: '2.0', id: msg.id, error: { code, message } }); };
    try {
      if (msg.method === 'initialize') {
        reply({
          protocolVersion: (msg.params && msg.params.protocolVersion) || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'ai-debug', version: '1.3.0' },
        });
      } else if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
        // notification: no response
      } else if (msg.method === 'ping') reply({});
      else if (msg.method === 'tools/list') reply({ tools });
      else if (msg.method === 'tools/call') {
        const p = msg.params || {};
        const tool = tools.find((t) => t.name === p.name);
        if (!tool) { fail(-32602, 'unknown tool: ' + p.name); return; }
        try { reply(await callTool(p.name, p.arguments || {})); }
        catch (e) { reply({ content: [{ type: 'text', text: String(e && e.message || e) }], isError: true }); }
      } else fail(-32601, 'method not found: ' + msg.method);
    } catch (e) { fail(-32603, String(e && e.message || e)); }
  };
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); continue; }
      handle(msg);
    }
  });
  await new Promise((resolve) => process.stdin.on('end', resolve));
}

export { runMcpServer };
