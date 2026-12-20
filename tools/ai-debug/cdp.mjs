/* Static server, Chrome launcher and a tiny CDP client. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { sleep, ensureDir, httpJson } from './util.mjs';

// ---------------------------------------------------------------------------
// Static server (inside daemon)

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8', '.map': 'application/json', '.webmanifest': 'application/manifest+json',
};

function startStaticServer(root) {
  const rootAbs = path.resolve(root);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        let rel;
        try { rel = decodeURIComponent(u.pathname); } catch { res.writeHead(400); res.end('bad path'); return; }
        if (rel.endsWith('/')) rel += 'index.html';
        const file = path.resolve(rootAbs, '.' + rel);
        if (file !== rootAbs && !file.startsWith(rootAbs + path.sep)) { res.writeHead(403); res.end('forbidden'); return; }
        let st;
        try { st = fs.statSync(file); } catch { res.writeHead(404); res.end('not found'); return; }
        let target = file;
        if (st.isDirectory()) target = path.join(file, 'index.html');
        fs.statSync(target);
        res.writeHead(200, {
          'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
          'cache-control': 'no-store',
        });
        fs.createReadStream(target).pipe(res);
      } catch (e) {
        res.writeHead(404); res.end('not found');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------------------
// Browser / CDP helpers (daemon side)

function findChrome(explicit) {
  const cands = [];
  if (explicit) cands.push(explicit);
  if (process.env.CHROME_PATH) cands.push(process.env.CHROME_PATH);
  if (process.env.AIDEBUG_CHROME) cands.push(process.env.AIDEBUG_CHROME);
  if (process.platform === 'win32') {
    const sysRoot = path.parse(process.execPath).root;
    const pf = process.env['PROGRAMFILES'] || path.join(sysRoot, 'Program Files');
    const pf86 = process.env['PROGRAMFILES(X86)'] || path.join(sysRoot, 'Program Files (x86)');
    const local = process.env['LOCALAPPDATA'] || '';
    cands.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Chromium', 'Application', 'chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    cands.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      const r = spawnSync('sh', ['-c', 'command -v ' + name], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) cands.push(r.stdout.trim());
    }
  }
  for (const c of cands) {
    try { if (c && fs.statSync(c).isFile()) return c; } catch {}
  }
  return null;
}

async function launchChrome(cfg, profileDir) {
  const chrome = findChrome(cfg.chromePath);
  if (!chrome) throw new Error('Chrome/Edge not found; pass --chrome <path> or set CHROME_PATH');
  fs.rmSync(profileDir, { recursive: true, force: true });
  ensureDir(profileDir);
  const args = [
    '--remote-debugging-port=0',
    '--user-data-dir=' + profileDir,
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-extensions', '--disable-default-apps', '--disable-component-update',
    '--disable-background-networking', '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--disable-dev-shm-usage', '--mute-audio',
    '--password-store=basic', '--use-mock-keychain',
    '--window-size=' + cfg.width + ',' + cfg.height,
  ];
  if (cfg.headless !== false) args.push('--headless=new');
  if (cfg.noSandbox || (process.platform === 'linux' && process.getuid && process.getuid() === 0)) args.push('--no-sandbox');
  args.push('about:blank');
  const proc = spawn(chrome, args, { stdio: 'ignore', windowsHide: true });
  proc.on('error', () => {});
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + 15000;
  let port = 0;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error('Chrome exited during startup (code ' + proc.exitCode + ')');
    try {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
      if (lines.length && Number(lines[0]) > 0) { port = Number(lines[0]); break; }
    } catch {}
    await sleep(100);
  }
  if (!port) { try { proc.kill(); } catch {} throw new Error('Chrome did not open a CDP port'); }
  return { proc, port, chrome };
}

async function waitForTarget(cdpBase, timeoutMs = 15000, preferId = '') {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const list = await httpJson(cdpBase + '/json/list', {}, 2000);
      const pages = (Array.isArray(list) ? list : []).filter((t) => t.type === 'page' && !/^devtools:\/\//.test(t.url || '') && t.webSocketDebuggerUrl);
      if (pages.length) {
        const preferred = (preferId && pages.find((t) => t.id === preferId)) ||
          pages.find((t) => !/^about:blank$/.test(t.url || '')) || pages[0];
        return preferred;
      }
    } catch (e) { lastErr = e.message; }
    await sleep(150);
  }
  throw new Error('CDP page target not found (' + lastErr + '). ' +
    'For Android: the APK must enable WebView debugging (marker "webview_debug" in app files + patched MainActivity), and the app must be in the foreground.');
}

class CDP {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
    this.closed = false;
    this.onEvent = () => {};
    this.onClose = () => {};
  }
  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => { if (!settled) { settled = true; try { ws.close(); } catch {} reject(new Error('CDP websocket open timeout')); } }, 10000);
      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve();
      });
      ws.addEventListener('error', (e) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('CDP websocket error')); }
      });
      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result || {});
        } else if (msg.method) {
          try { this.onEvent(msg.method, msg.params || {}); } catch {}
        }
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP connection closed')); }
        this.pending.clear();
        this.onClose();
      });
    });
  }
  send(method, params = {}, timeoutMs = 30000) {
    if (this.closed || !this.ws) return Promise.reject(new Error('CDP is not connected'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (e) {
        clearTimeout(timer); this.pending.delete(id); reject(e);
      }
    });
  }
  close() {
    this.closed = true;
    try { this.ws && this.ws.close(); } catch {}
  }
}

export { MIME, startStaticServer, findChrome, launchChrome, waitForTarget, CDP };
