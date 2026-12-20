#!/usr/bin/env node
/*
 * ai-debug.mjs - AI-friendly inspection/control CLI for web apps and Android
 * WebView/Tauri apps over Chrome DevTools Protocol (CDP).
 *
 * No npm dependencies. Node 22+ (built-in WebSocket/fetch), Chrome/Edge (or
 * Chromium) for local runs, optional adb for a real Android device.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(__filename), '..');
const STATE_DIR = path.join(REPO, '.aidebug');
const SESSION_FILE = path.join(STATE_DIR, 'session.json');
const LOG_FILE = path.join(STATE_DIR, 'daemon.log');
const SHOTS_DIR = path.join(STATE_DIR, 'screens');
const AUDITS_DIR = path.join(STATE_DIR, 'audits');

const BOOL_FLAGS = new Set([
  'json', 'full', 'snap', 'touch', 'clear', 'failed', 'headed', 'mobile', 'desktop',
  'app', 'standalone', 'tauri', 'shots', 'no-shot', 'no-launch', 'restart', 'no-restart',
  'all', 'help', 'version', 'quiet', 'append', 'no-sandbox',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function parseArgv(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { args.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      let key, val;
      if (eq >= 0) {
        key = a.slice(2, eq);
        val = a.slice(eq + 1);
      } else {
        key = a.slice(2);
        if (BOOL_FLAGS.has(key)) {
          val = true;
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
          val = argv[++i];
        } else {
          val = true;
        }
      }
      flags[key] = val;
    } else {
      args.push(a);
    }
  }
  return { args, flags };
}

function fatal(msg) {
  console.error('ai-debug: ' + msg);
  process.exit(1);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(file, obj) {
  ensureDir(path.dirname(file));
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function readSession() {
  try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return null; }
}

function removeSession() {
  try { fs.unlinkSync(SESSION_FILE); } catch {}
}

function cleanupProfiles() {
  try {
    for (const name of fs.readdirSync(STATE_DIR)) {
      if (name.startsWith('profile-')) {
        try { fs.rmSync(path.join(STATE_DIR, name), { recursive: true, force: true }); } catch {}
      }
    }
  } catch {}
}

function isAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function killTree(pid) {
  if (!pid) return;
  // process.kill maps to TerminateProcess on Windows; avoid spawning taskkill
  // from a detached daemon (it can fail/produce a console window).
  try { process.kill(pid); } catch {}
}

async function httpJson(url, opts = {}, timeoutMs = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('invalid JSON from ' + url + ': ' + text.slice(0, 200)); }
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function callDaemon(cmd, args, flags, timeoutMs = 120000) {
  const session = readSession();
  if (!session || session.status !== 'ready') {
    fatal('no active session; run "node tools/ai-debug.mjs start --app" (or "android --serial ...") first');
  }
  const sendArgs = cmd === 'screenshot' && args.length && !args[0].startsWith('--') ? args.slice(1) : args;
  let res;
  try {
    res = await httpJson(`http://127.0.0.1:${session.port}/cmd`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aidebug-token': session.token },
      body: JSON.stringify({ cmd, args: sendArgs, flags }),
    }, timeoutMs);
  } catch (e) {
    fatal('daemon is not responding (' + e.message + '); run "stop" and start again');
  }
  if (!res.ok) fatal(res.error || 'command failed');
  const result = res.result || {};
  if (result.screenshot) {
    const outArg = cmd === 'screenshot' && args.length && !args[0].startsWith('--') ? args[0] : '';
    const file = outArg
      ? path.resolve(process.cwd(), outArg)
      : path.join(SHOTS_DIR, result.screenshot.defaultName || ('shot-' + stamp() + '.png'));
    ensureDir(path.dirname(file));
    const buf = Buffer.from(result.screenshot.base64, 'base64');
    fs.writeFileSync(file, buf);
    const info = { path: file, bytes: buf.length, width: result.screenshot.width, height: result.screenshot.height };
    if (flags.json) console.log(JSON.stringify(info, null, 2));
    else console.log(`screenshot: ${file} (${info.width}x${info.height}, ${info.bytes} bytes)`);
    return;
  }
  if (flags.json) {
    console.log(JSON.stringify(result.data !== undefined ? result.data : result, null, 2));
  } else if (result.text !== undefined) {
    console.log(result.text);
  } else {
    console.log(JSON.stringify(result));
  }
}

async function stopSession() {
  const session = readSession();
  if (!session) {
    console.log('ai-debug: no active session');
    return;
  }
  if (session.port && session.pid) {
    try {
      await httpJson(`http://127.0.0.1:${session.port}/shutdown`, {
        method: 'POST',
        headers: { 'x-aidebug-token': session.token || '' },
      }, 3000);
    } catch {}
  }
  await sleep(300);
  if (isAlive(session.pid)) killTree(session.pid);
  if (session.adb && session.adb.serial && session.adb.forwardPort) {
    try {
      const args = ['-s', session.adb.serial, 'forward', '--remove', 'tcp:' + session.adb.forwardPort];
      spawnSync(session.adb.adb || 'adb', args, { stdio: 'ignore' });
    } catch {}
  }
  removeSession();
  await sleep(200);
  cleanupProfiles();
  console.log('ai-debug: stopped' + (session.mode ? ' (' + session.mode + ')' : ''));
}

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

async function waitForTarget(cdpBase, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const list = await httpJson(cdpBase + '/json/list', {}, 2000);
      const pages = (Array.isArray(list) ? list : []).filter((t) => t.type === 'page' && !/^devtools:\/\//.test(t.url || '') && t.webSocketDebuggerUrl);
      if (pages.length) {
        const preferred = pages.find((t) => !/^about:blank$/.test(t.url || '')) || pages[0];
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

function normText(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function fmtConsoleArg(a) {
  if (!a) return '';
  if (Object.prototype.hasOwnProperty.call(a, 'value')) {
    if (typeof a.value === 'string') return a.value;
    try { return JSON.stringify(a.value); } catch { return String(a.value); }
  }
  if (a.unserializableValue) return a.unserializableValue;
  if (a.description) return a.description;
  if (a.preview && Array.isArray(a.preview.properties)) {
    return (a.preview.description || a.type || '') + ' {' + a.preview.properties.map((p) => p.name + ': ' + (p.value || '')).join(', ') + '}';
  }
  return a.type || '';
}

// ---------------------------------------------------------------------------
// In-page functions (serialized with toString and evaluated in the page)

function pageSnapshot(opts) {
  const KEY = '__aiDebug';
  const st = window[KEY] || (window[KEY] = { refs: new Map() });
  st.refs = new Map();
  let seq = 0;
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const maxText = Math.max(20, Number(opts.maxText) || 140);
  const limit = Math.max(1, Number(opts.limit) || 300);
  const filter = opts.filter ? String(opts.filter).toLowerCase() : '';
  const INTERACTIVE = 'a[href],button,summary,input:not([type="hidden"]),select,textarea,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="menuitem"],[role="option"],[role="combobox"],[onclick],[contenteditable=""],[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
  const TEXT_TAGS = new Set(['p', 'li', 'td', 'th', 'dt', 'dd', 'figcaption', 'pre', 'blockquote', 'caption', 'address', 'legend', 'label']);
  function labelControl(el) {
    if (el.tagName !== 'LABEL') return null;
    if (el.control) return el.control;
    return el.querySelector('input:not([type="hidden"]),select,textarea');
  }

  function cleanText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('script,style,noscript,template,[aria-hidden="true"],[hidden]').forEach((n) => n.remove());
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const t = norm(node.textContent || '');
        if (t) parts.push(t);
      } else if (node.nodeType === 1) {
        for (const child of node.childNodes) walk(child);
      }
    };
    walk(clone);
    return norm(parts.join(' '));
  }
  function rawName(el) {
    const tag = el.tagName;
    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.trim()) return norm(aria);
    const lb = el.getAttribute && el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => {
        const n = document.getElementById(id);
        return n ? cleanText(n) : '';
      }).join(' ');
      if (t.trim()) return norm(t);
    }
    if (tag === 'IMG') return norm(el.getAttribute('alt') || el.getAttribute('title') || '');
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return norm(el.value || '');
      const labels = el.labels ? Array.from(el.labels).map((l) => cleanText(l)).join(' ') : '';
      return norm(labels || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '');
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA') {
      const labels = el.labels ? Array.from(el.labels).map((l) => cleanText(l)).join(' ') : '';
      return norm(labels || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '');
    }
    return cleanText(el);
  }
  function isShown(el) {
    if (!el.isConnected) return false;
    if (el.closest('[hidden],[aria-hidden="true"]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  }
  function roleOf(el, tag, roleAttr) {
    if (roleAttr) return roleAttr;
    if (tag === 'label') {
      const c = labelControl(el);
      if (c) return roleOf(c, c.tagName.toLowerCase(), c.getAttribute('role') || '');
      return 'text';
    }
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'img') return 'img';
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'file') return 'file';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    if (el.hasAttribute('onclick')) return 'button';
    return 'text';
  }
  function hasDirectText(el) {
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.textContent && n.textContent.trim()) return true;
    }
    return false;
  }
  function truncName(s) {
    return s.length > maxText ? s.slice(0, maxText - 1) + '…' : s;
  }

  const covered = new Set();
  function isCovered(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (covered.has(p)) return true;
    }
    return false;
  }
  const items = [];
  let truncated = false;
  const body = document.body;
  const els = body ? body.querySelectorAll('*') : [];
  for (const el of els) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'link' || tag === 'meta' || tag === 'br' || tag === 'hr') continue;
    if (isCovered(el)) continue;
    if (el.closest('[hidden],[aria-hidden="true"]')) continue;
    if (!isShown(el)) continue;
    const roleAttr = (el.getAttribute('role') || '').toLowerCase();
    const ctrl = labelControl(el);
    const interactive = el.matches(INTERACTIVE) || !!ctrl;
    const heading = /^h[1-6]$/.test(tag) || roleAttr === 'heading';
    const image = tag === 'img';
    const textBlock = !interactive && !heading && !image && (TEXT_TAGS.has(tag) || hasDirectText(el));
    if (!interactive && !heading && !image && !textBlock) continue;
    const role = roleOf(el, tag, roleAttr);
    const name = truncName(rawName(el));
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const item = { role, name, tag, x, y, w: Math.round(r.width), h: Math.round(r.height) };
    const off = r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth;
    if (off) item.off = true;
    if (el.id) item.id = el.id;
    if (role === 'heading') item.level = Number(tag[1]) || Number(el.getAttribute('aria-level')) || 2;
    if (interactive) {
      const ctl = ctrl || el;
      if (ctl.disabled || ctl.getAttribute('aria-disabled') === 'true') item.disabled = true;
      if (ctl.checked === true || ctl.getAttribute('aria-checked') === 'true') item.checked = true;
      if (ctl.getAttribute('aria-expanded') === 'true') item.expanded = true;
      if (ctl.getAttribute('aria-pressed') === 'true') item.pressed = true;
      if (ctl.getAttribute('aria-selected') === 'true') item.selected = true;
      if (ctl.required) item.required = true;
      if (ctl.readOnly) item.readonly = true;
      if (tag === 'a') {
        const href = el.getAttribute('href');
        if (href !== null) item.href = href.length > 140 ? href.slice(0, 139) + '…' : href;
      }
      const ctag = ctl.tagName;
      if (ctag === 'INPUT' || ctag === 'TEXTAREA' || ctag === 'SELECT') {
        const type = (ctl.getAttribute('type') || '').toLowerCase();
        if (!['button', 'submit', 'reset', 'checkbox', 'radio', 'file'].includes(type)) {
          let val = ctl.value == null ? '' : String(ctl.value);
          if (type === 'password') val = val ? '•••' : '';
          item.value = val.length > 160 ? val.slice(0, 159) + '…' : val;
        }
      }
    }
    if (image) {
      item.src = truncName(el.getAttribute('src') || '');
      if (el.complete && el.naturalWidth === 0) item.broken = true;
    }
    if (filter) {
      const hay = (role + ' ' + name + ' ' + (item.id || '') + ' ' + (item.href || '')).toLowerCase();
      if (!hay.includes(filter)) continue;
    }
    if (items.length >= limit) { truncated = true; break; }
    const ref = 'e' + (++seq);
    st.refs.set(ref, el);
    item.ref = ref;
    items.push(item);
    if (interactive || heading) covered.add(el);
  }
  return {
    url: location.href,
    title: document.title,
    viewport: {
      w: window.innerWidth, h: window.innerHeight,
      scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY),
      docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight,
    },
    bodyClass: body ? body.className : '',
    items, truncated,
  };
}

function pageResolve(target, nth) {
  const st = window.__aiDebug;
  const visibleLoose = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden],[aria-hidden="true"]')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  if (/^e\d+$/.test(target)) {
    if (!st || !st.refs || !st.refs.has(target)) throw new Error('unknown or stale ref ' + target + ' (run snapshot again)');
    const el = st.refs.get(target);
    if (!el.isConnected) throw new Error('ref ' + target + ' is no longer in the page (run snapshot again)');
    return el;
  }
  let sel = null, text = null;
  if (target.startsWith('css=')) sel = target.slice(4);
  else if (target.startsWith('text=')) text = target.slice(5);
  else if (/^(#|\.|\[)/.test(target) || target.includes('>')) sel = target;
  else text = target;
  if (sel !== null) {
    let list;
    try { list = Array.from(document.querySelectorAll(sel)); } catch (e) { throw new Error('bad selector: ' + sel); }
    list = list.filter(visibleLoose);
    const el = list[nth || 0];
    if (!el) throw new Error('selector matched no visible elements: ' + sel);
    return el;
  }
  // text match over interactive/heading/text elements; exact names first
  const q = String(text || '').toLowerCase();
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const cleanText = (el) => {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('script,style,noscript,template,[aria-hidden="true"],[hidden]').forEach((n) => n.remove());
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === 3) {
        const t = norm(node.textContent || '');
        if (t) parts.push(t);
      } else if (node.nodeType === 1) {
        for (const child of node.childNodes) walk(child);
      }
    };
    walk(clone);
    return norm(parts.join(' '));
  };
  const nameOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return norm(aria);
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type)) return norm(el.value || '');
      const labels = el.labels ? Array.from(el.labels).map((l) => cleanText(l)).join(' ') : '';
      return norm(labels || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '');
    }
    if (el.tagName === 'IMG') return norm(el.getAttribute('alt') || el.getAttribute('title') || '');
    return cleanText(el);
  };
  const selAll = 'a[href],button,summary,input:not([type="hidden"]),select,textarea,label,h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,figcaption,pre,blockquote,span,div,[role]';
  const cands = [];
  for (const el of document.body.querySelectorAll(selAll)) {
    if (!visibleLoose(el)) continue;
    const n = nameOf(el);
    if (!n) continue;
    const lower = n.toLowerCase();
    if (lower === q) cands.push({ el, score: 0, len: n.length });
    else if (lower.includes(q)) cands.push({ el, score: 1 + lower.indexOf(q) / 1000, len: n.length });
  }
  cands.sort((a, b) => a.score - b.score || a.len - b.len);
  const el = cands[nth || 0] && cands[nth || 0].el;
  if (!el) throw new Error('no visible element with text: ' + text);
  return el;
}

function pageTargetInfo(target, nth) {
  const el = pageResolve(target, nth || 0);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const clean = el.cloneNode(true);
  clean.querySelectorAll('[aria-hidden="true"],[hidden]').forEach((n) => n.remove());
  let name = norm(el.getAttribute('aria-label') || '');
  if (!name) {
    if (el.tagName === 'INPUT') name = norm(el.labels ? Array.from(el.labels).map((l) => l.textContent).join(' ') : (el.value || el.placeholder || ''));
    else if (el.tagName === 'IMG') name = norm(el.alt || '');
    else name = norm(clean.textContent || '');
  }
  const role = el.getAttribute('role') || (el.tagName === 'A' ? 'link' : el.tagName.toLowerCase());
  return {
    tag: el.tagName.toLowerCase(), role,
    name: name.length > 120 ? name.slice(0, 119) + '…' : name,
    id: el.id || '', x: r.left + r.width / 2, y: r.top + r.height / 2,
    w: r.width, h: r.height,
  };
}

function pageFocus(target, nth, append) {
  const el = pageResolve(target, nth || 0);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  el.focus();
  const tag = el.tagName;
  const editable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  if (!editable) throw new Error('element is not editable (' + tag + ')');
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].includes(type)) {
      throw new Error('cannot fill input type=' + type + '; use click');
    }
    if (typeof el.setSelectionRange === 'function') {
      if (append) el.setSelectionRange(el.value.length, el.value.length);
      else el.select();
    }
  } else if (el.isContentEditable) {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    if (append) { range.collapse(false); sel.addRange(range); }
    else sel.addRange(range);
  }
  return { tag: tag.toLowerCase(), id: el.id || '', value: el.value == null ? '' : String(el.value) };
}

function pageFillVerify(target, nth, text, append, usedInsert) {
  const el = pageResolve(target, nth || 0);
  let expected;
  if (el.tagName === 'SELECT') {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    expected = el.value;
  } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    expected = append ? String(el.value || '') + text : text;
    if (String(el.value) !== expected) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, expected);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (usedInsert) {
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } else {
    expected = append ? String(el.textContent || '') + text : text;
    if (String(el.textContent || '') !== expected) {
      el.textContent = expected;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  const actual = el.value == null ? String(el.textContent || '') : String(el.value);
  return { actual, tag: el.tagName.toLowerCase(), id: el.id || '' };
}

function pageScroll(mode, a, b, target, nth) {
  if (mode === 'top') window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  else if (mode === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, left: 0, behavior: 'instant' });
  else if (mode === 'to') {
    const el = pageResolve(target, nth || 0);
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  } else {
    window.scrollBy({ top: b || 0, left: a || 0, behavior: 'instant' });
  }
  return { x: Math.round(window.scrollX), y: Math.round(window.scrollY), docH: document.documentElement.scrollHeight, h: window.innerHeight };
}

function pageState() {
  return {
    url: location.href, title: document.title, readyState: document.readyState,
    bodyClass: document.body ? document.body.className : '',
    viewport: { w: window.innerWidth, h: window.innerHeight, scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY), docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight },
    active: document.activeElement && document.activeElement !== document.body ? (document.activeElement.id || document.activeElement.tagName.toLowerCase()) : '',
  };
}

function pageLinks() {
  const seen = new Set();
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.href;
    if (!href || !/^https?:/i.test(href)) continue;
    const clean = href.split('#')[0];
    if (seen.has(clean)) continue;
    seen.add(clean);
    const text = String(a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    out.push({ href: clean, text: text.slice(0, 80) });
  }
  return out;
}

function pageTargetRect(target, nth) {
  const el = pageResolve(target, nth || 0);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height, scrollX: window.scrollX, scrollY: window.scrollY };
}

function pageAudit(opts) {
  const issues = [];
  const minTap = Number(opts.minTap) || 44;
  const vw = window.innerWidth;
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const loc = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    const cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (cls.length) s += '.' + cls.join('.');
    const txt = norm(el.innerText || el.textContent || '').slice(0, 40);
    if (txt) s += ' "' + txt + '"';
    return s;
  };
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden],[aria-hidden="true"]')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const add = (severity, type, message, el) => {
    issues.push({ severity, type, message, locator: el ? loc(el) : '' });
  };

  // Broken images
  for (const img of document.querySelectorAll('img')) {
    if (!shown(img)) continue;
    if (img.complete && img.naturalWidth === 0) {
      add('error', 'broken-image', 'image failed to load: ' + (img.getAttribute('src') || ''), img);
    }
  }

  // Duplicate IDs
  const ids = new Map();
  for (const el of document.querySelectorAll('[id]')) {
    const id = el.id;
    if (!id) continue;
    if (!ids.has(id)) ids.set(id, []);
    ids.get(id).push(el);
  }
  for (const [id, list] of ids) {
    if (list.length > 1) add('warn', 'duplicate-id', 'id="' + id + '" appears ' + list.length + ' times', list[0]);
  }

  // Horizontal page overflow
  const docW = document.documentElement.scrollWidth;
  if (docW > vw + 1) {
    add('warn', 'horizontal-overflow', 'page scrollWidth ' + docW + 'px exceeds viewport ' + vw + 'px', document.body);
    const offenders = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 || r.left < -1) {
        const over = Math.max(r.right - vw, -r.left);
        if (over > 1) offenders.push({ el, over });
      }
    }
    offenders.sort((a, b) => b.over - a.over);
    for (const o of offenders.slice(0, 6)) {
      add('warn', 'overflow-element', 'element overflows viewport horizontally by ' + Math.round(o.over) + 'px', o.el);
    }
  }

  // Clipped text (overflow hidden/clip with content larger than box)
  const clipped = new Set();
  for (const el of document.body.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'template', 'input', 'textarea', 'select', 'option', 'svg', 'canvas', 'img'].includes(tag)) continue;
    if (!shown(el)) continue;
    let flaggedAncestor = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (clipped.has(p)) { flaggedAncestor = true; break; }
    }
    if (flaggedAncestor) continue;
    const txt = norm(el.textContent || '');
    if (!txt) continue;
    const cs = getComputedStyle(el);
    const ox = cs.overflowX, oy = cs.overflowY;
    if (!['hidden', 'clip'].includes(ox) && !['hidden', 'clip'].includes(oy)) continue;
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') continue;
    if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 2) continue;
    const dw = el.scrollWidth - el.clientWidth, dh = el.scrollHeight - el.clientHeight;
    if (dw > 2 || dh > 2) {
      clipped.add(el);
      add('warn', 'text-clipped', 'content clipped by ' + Math.max(0, dw) + 'x' + Math.max(0, dh) + 'px (overflow ' + ox + '/' + oy + ')', el);
    }
  }

  // Interactive elements: tiny tap targets and missing accessible names
  const interactiveSel = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,label:has(input:not([type="hidden"]),select,textarea),[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[onclick]';
  const accName = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return norm(aria);
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((n) => norm(n.textContent || '')).join(' ');
      if (t) return norm(t);
    }
    if (el.labels && el.labels.length) {
      const t = Array.from(el.labels).map((l) => norm(l.textContent || '')).join(' ');
      if (t) return norm(t);
    }
    const tag = el.tagName;
    if (tag === 'IMG') return norm(el.getAttribute('alt') || '');
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type)) return norm(el.value || '');
      return norm(el.getAttribute('placeholder') || el.getAttribute('title') || '');
    }
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"],[hidden]').forEach((n) => n.remove());
    return norm(clone.textContent || el.getAttribute('title') || '');
  };
  for (const el of document.body.querySelectorAll(interactiveSel)) {
    if (!shown(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const inlineLink = tag === 'a' && cs.display === 'inline' && !!el.closest('p,li,td,dd,label,figcaption');
    const name = accName(el);
    if (!name) add('warn', 'unlabeled-control', 'interactive element has no accessible name', el);
    if (!inlineLink && (r.width < minTap - 0.5 || r.height < minTap - 0.5)) {
      add('warn', 'tiny-tap-target', 'tap target ' + Math.round(r.width) + 'x' + Math.round(r.height) + 'px is smaller than ' + minTap + 'px', el);
    }
  }

  return {
    url: location.href, title: document.title,
    issues,
    stats: {
      viewport: vw + 'x' + window.innerHeight, doc: document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight,
      interactive: document.body.querySelectorAll(interactiveSel).length,
      images: document.querySelectorAll('img').length,
      links: document.querySelectorAll('a[href]').length,
    },
  };
}

// ---------------------------------------------------------------------------
// Daemon

function formatSnapshotText(snap) {
  const lines = [];
  lines.push('URL: ' + snap.url);
  lines.push('Title: ' + snap.title);
  const v = snap.viewport;
  lines.push('Viewport: ' + v.w + 'x' + v.h + ' scroll=(' + v.scrollX + ',' + v.scrollY + ') doc=' + v.docW + 'x' + v.docH + (snap.bodyClass ? ' body="' + snap.bodyClass + '"' : ''));
  for (const it of snap.items) {
    let line = '[' + it.ref + '] ' + it.role + (it.level ? it.level : '') + ' ' + JSON.stringify(it.name);
    if (it.id) line += ' #' + it.id;
    if (it.href !== undefined) line += ' -> ' + it.href;
    if (it.value !== undefined) line += ' value=' + JSON.stringify(it.value);
    if (it.checked) line += ' [checked]';
    if (it.disabled) line += ' [disabled]';
    if (it.expanded) line += ' [expanded]';
    if (it.pressed) line += ' [pressed]';
    if (it.selected) line += ' [selected]';
    if (it.required) line += ' [required]';
    if (it.readonly) line += ' [readonly]';
    if (it.broken) line += ' [BROKEN]';
    line += ' @' + it.x + ',' + it.y + (it.off ? ' (off)' : '');
    lines.push(line);
  }
  if (snap.truncated) lines.push('… snapshot truncated (use --limit or --max-text)');
  const off = snap.items.filter((i) => i.off).length;
  lines.push(snap.items.length + ' items' + (off ? ' (' + off + ' offscreen)' : ''));
  return lines.join('\n');
}

async function runDaemon(configPath) {
  ensureDir(STATE_DIR);
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { process.exit(1); }
  try { fs.unlinkSync(configPath); } catch {}
  cfg.width = Number(cfg.width) || 412;
  cfg.height = Number(cfg.height) || 915;
  cfg.scale = Number(cfg.scale) || 2;
  if (cfg.mobile === undefined) cfg.mobile = true;

  const state = {
    cfg,
    cdp: null, target: null, connected: false,
    cdpBase: null, chromeProc: null, chromePid: 0, profileDir: '',
    server: null, serverUrl: '',
    logs: [], issues: [], requests: new Map(), requestLog: [],
    nextReqSeq: 0,
    closing: false, reconnecting: false,
    session: null,
    currentUrl: '',
  };

  const pushCap = (arr, v, cap = 600) => {
    arr.push(v);
    if (arr.length > cap) arr.splice(0, arr.length - cap);
  };

  function onCdpEvent(method, p) {
    if (method === 'Runtime.consoleAPICalled') {
      const type = p.type || 'log';
      const level = type === 'error' || type === 'assert' ? 'error' : (type === 'warning' ? 'warn' : (type === 'info' ? 'info' : 'log'));
      const text = (p.args || []).map(fmtConsoleArg).join(' ');
      const entry = { kind: 'console', level, type, text: trunc(text, 2000), url: '', line: 0, t: Date.now() };
      pushCap(state.logs, entry);
      if (level === 'error' || level === 'warn') {
        pushCap(state.issues, { kind: 'console.' + type, level: level === 'warn' ? 'warn' : 'error', text: entry.text, url: '', t: entry.t });
      }
    } else if (method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails || {};
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception';
      const entry = { kind: 'exception', level: 'error', text: trunc(String(text), 3000), url: d.url || '', line: d.lineNumber || 0, t: Date.now() };
      pushCap(state.logs, entry);
      pushCap(state.issues, { kind: 'exception', level: 'error', text: entry.text + (entry.url ? ' (' + entry.url + ':' + (entry.line + 1) + ')' : ''), url: entry.url, t: entry.t });
    } else if (method === 'Log.entryAdded') {
      const e = p.entry || {};
      const level = e.level === 'error' ? 'error' : (e.level === 'warning' ? 'warn' : (e.level === 'info' ? 'info' : 'log'));
      const entry = { kind: 'browser', level, text: trunc(String(e.text || ''), 2000), url: e.url || '', line: e.lineNumber || 0, t: Date.now() };
      pushCap(state.logs, entry);
      if (level === 'error') pushCap(state.issues, { kind: 'browser.' + (e.source || 'log'), level: 'error', text: entry.text + (entry.url ? ' (' + entry.url + ')' : ''), url: entry.url, t: entry.t });
      else if (level === 'warn' && e.source !== 'deprecation') pushCap(state.issues, { kind: 'browser.warn', level: 'warn', text: entry.text, url: entry.url, t: entry.t });
    } else if (method === 'Network.requestWillBeSent') {
      const url = p.request && p.request.url;
      if (!url || /^(data:|blob:|about:|devtools:)/.test(url)) return;
      const id = p.requestId;
      const prev = state.requests.get(id);
      state.requests.set(id, {
        id, url, method: (p.request && p.request.method) || 'GET',
        type: p.type || '', status: prev ? prev.status : null, failed: false, error: '',
        started: Date.now(), redirected: prev ? true : false,
      });
      if (state.requests.size > 500) {
        const first = state.requests.keys().next().value;
        state.requests.delete(first);
      }
    } else if (method === 'Network.responseReceived') {
      const id = p.requestId;
      const req = state.requests.get(id);
      const resp = p.response || {};
      if (req) { req.status = resp.status; req.type = p.type || req.type; req.mime = resp.mimeType; }
      if (resp.status >= 400 && resp.url && !/^(data:|blob:)/.test(resp.url)) {
        const entry = { kind: 'http', level: 'error', text: 'HTTP ' + resp.status + ' ' + resp.url, url: resp.url, status: resp.status, t: Date.now() };
        pushCap(state.logs, entry);
        pushCap(state.issues, { kind: 'http', level: 'error', text: entry.text, url: resp.url, t: entry.t });
      }
    } else if (method === 'Network.loadingFailed') {
      const id = p.requestId;
      const req = state.requests.get(id);
      state.requests.delete(id);
      const url = req ? req.url : '';
      const error = p.errorText || 'loading failed';
      const aborted = p.canceled || /ERR_ABORTED/.test(error);
      const entry = { kind: 'network', level: aborted ? 'warn' : 'error', text: error + (url ? ' ' + url : ''), url, error, t: Date.now() };
      pushCap(state.logs, entry);
      if (!aborted) pushCap(state.issues, { kind: 'network', level: 'error', text: entry.text, url, t: entry.t });
      pushCap(state.requestLog, { id, url, method: req ? req.method : '', type: p.type || (req && req.type) || '', status: 0, failed: true, error });
    } else if (method === 'Network.loadingFinished') {
      const id = p.requestId;
      const req = state.requests.get(id);
      if (req) {
        state.requests.delete(id);
        pushCap(state.requestLog, { id, url: req.url, method: req.method, type: req.type, status: req.status || 200, failed: false, error: '' });
      }
    } else if (method === 'Page.javascriptDialogOpening') {
      const entry = { kind: 'dialog', level: 'warn', text: (p.type || 'dialog') + ': ' + (p.message || ''), url: p.url || '', t: Date.now() };
      pushCap(state.logs, entry);
      pushCap(state.issues, { kind: 'dialog', level: 'warn', text: entry.text, url: entry.url, t: entry.t });
      // Do not let native dialogs block automated inspection.
      state.cdp && state.cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    } else if (method === 'Page.frameNavigated') {
      if (p.frame && !p.frame.parentId) state.currentUrl = p.frame.url || state.currentUrl;
    } else if (method === 'Inspector.targetCrashed') {
      pushCap(state.logs, { kind: 'crash', level: 'error', text: 'page target crashed', url: '', t: Date.now() });
      pushCap(state.issues, { kind: 'crash', level: 'error', text: 'page target crashed', url: '', t: Date.now() });
    }
  }

  async function connectCdp() {
    const target = await waitForTarget(state.cdpBase, 15000);
    state.target = target;
    state.currentUrl = target.url || state.currentUrl;
    const cdp = new CDP(target.webSocketDebuggerUrl);
    cdp.onEvent = onCdpEvent;
    cdp.onClose = () => {
      state.connected = false;
      if (!state.closing) scheduleReconnect();
    };
    await cdp.connect();
    state.cdp = cdp;
    state.connected = true;
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable', { maxTotalBufferSize: 50 * 1024 * 1024, maxResourceBufferSize: 10 * 1024 * 1024 });
    if (cfg.mode === 'browser') {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: cfg.width, height: cfg.height, deviceScaleFactor: cfg.scale, mobile: !!cfg.mobile,
      });
      if (cfg.mobile || cfg.touch) {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      }
    }
    if (cfg.standalone || cfg.app || cfg.tauri) {
      const srcParts = [];
      if (cfg.standalone || cfg.app) {
        srcParts.push("try{Object.defineProperty(navigator,'standalone',{get:function(){return true;},configurable:true});}catch(e){}");
      }
      if (cfg.tauri) {
        srcParts.push("try{window.__TAURI_INTERNALS__=window.__TAURI_INTERNALS__||{};}catch(e){}");
      }
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: srcParts.join('\n') });
    }
  }

  function scheduleReconnect() {
    if (state.closing || state.reconnecting) return;
    state.reconnecting = true;
    (async () => {
      while (!state.closing && !state.connected) {
        await sleep(400);
        try {
          await connectCdp();
        } catch (e) { /* keep trying while app/page is restarting */ }
      }
      state.reconnecting = false;
    })();
  }

  async function ensureConnected(waitMs = 4000) {
    const deadline = Date.now() + waitMs;
    while (!state.connected || !state.cdp) {
      if (Date.now() > deadline) throw new Error('CDP is not connected (app/page closed or navigation in progress)');
      await sleep(100);
    }
  }

  function rawEvaluate(expression, opts = {}) {
    if (!state.cdp) return Promise.reject(new Error('CDP is not connected'));
    return state.cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: opts.awaitPromise !== false,
      returnByValue: !!opts.returnByValue,
      userGesture: true,
      includeCommandLineAPI: false,
    }, opts.timeout || 30000);
  }

  async function evaluate(expression, opts = {}) {
    const res = await rawEvaluate(expression, { returnByValue: true, ...opts });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'evaluation failed';
      throw new Error(String(text).split('\n')[0]);
    }
    return res.result ? res.result.value : undefined;
  }

  async function callPage(fn, ...args) {
    const serialized = args.map((a) => JSON.stringify(a)).join(', ');
    // pageResolve is shared by several in-page helpers; its source is not part
    // of fn.toString(), so include it in the evaluated closure.
    const expr = `(() => { const pageResolve = ${pageResolve.toString()}; return (${fn.toString()})(${serialized}); })()`;
    return evaluate(expr);
  }

  async function waitReady(timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
      try {
        const r = await evaluate('document.readyState', { timeout: 800 });
        last = r;
        if (r === 'complete' || r === 'interactive') {
          await sleep(120);
          return;
        }
      } catch (e) { last = e.message; }
      await sleep(100);
    }
    if (last === 'loading') return;
  }

  async function settle(waitMs = 180) {
    if (waitMs > 0) await sleep(waitMs);
    await waitReady(4000);
    await sleep(60);
  }

  async function navigateAndWait(url, waitMs = 150) {
    await ensureConnected();
    state.currentUrl = url;
    try { await state.cdp.send('Page.navigate', { url }); }
    catch (e) { throw new Error('navigate failed: ' + e.message); }
    await waitReady(10000);
    if (waitMs > 0) await sleep(waitMs);
  }

  async function getPageState() {
    try { return await callPage(pageState); }
    catch (e) { return { url: state.currentUrl || '', title: '', readyState: 'unknown', error: e.message }; }
  }

  async function snapshot(opts = {}) {
    const so = {
      limit: Number(opts.limit) || 300,
      maxText: Number(opts.maxText) || (opts.full ? 500 : 140),
      filter: opts.filter || '',
    };
    return callPage(pageSnapshot, so);
  }

  function runtimeIssueSummary() {
    return { total: state.issues.length, errors: state.issues.filter((i) => i.level === 'error').length, warnings: state.issues.filter((i) => i.level === 'warn').length };
  }

  async function doClick(target, opts = {}) {
    const info = await callPage(pageTargetInfo, target, Number(opts.nth) || 0);
    if (!info || !isFinite(info.x) || !isFinite(info.y) || info.w < 0.5 || info.h < 0.5) throw new Error('target has no clickable box');
    const x = Math.round(info.x * 10) / 10;
    const y = Math.round(info.y * 10) / 10;
    if (opts.touch) {
      await state.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }] });
      await state.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    }
    await settle(Number(opts.wait) || 160);
    const page = await getPageState();
    return { info, page, x, y };
  }

  const KEYMAP = {
    Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
    Tab: { key: 'Tab', code: 'Tab', vk: 9 },
    Escape: { key: 'Escape', code: 'Escape', vk: 27 },
    Esc: { key: 'Escape', code: 'Escape', vk: 27 },
    Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
    Delete: { key: 'Delete', code: 'Delete', vk: 46 },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
    Up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
    Down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
    Left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
    Right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
    Home: { key: 'Home', code: 'Home', vk: 36 },
    End: { key: 'End', code: 'End', vk: 35 },
    PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
    PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
    Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  };

  async function doPress(key) {
    if (!key) throw new Error('press: missing key');
    if (key.length === 1) {
      await state.cdp.send('Input.insertText', { text: key });
    } else {
      const k = KEYMAP[key] || KEYMAP[key[0].toUpperCase() + key.slice(1)];
      if (!k) throw new Error('unknown key: ' + key + ' (try Enter, Tab, Escape, Backspace, ArrowDown, ... or a single character)');
      const down = { type: k.text ? 'keyDown' : 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
      if (k.text) down.text = k.text;
      if (k.text) down.unmodifiedText = k.text;
      await state.cdp.send('Input.dispatchKeyEvent', down);
      await state.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
    }
    await sleep(100);
    return getPageState();
  }

  async function takeScreenshotData(opts) {
    let params = { format: 'png', fromSurface: true };
    if (opts.full) {
      const metrics = await state.cdp.send('Page.getLayoutMetrics');
      const cs = metrics.cssContentSize || metrics.contentSize || {};
      let dpr = 1;
      try { dpr = Number(await evaluate('window.devicePixelRatio || 1')) || 1; } catch {}
      const maxCssH = Math.max(500, Math.floor(16000 / dpr));
      const height = Math.min(maxCssH, Math.ceil(cs.height || 1));
      params = {
        ...params, captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.max(1, Math.ceil(cs.width || 1)), height, scale: 1 },
      };
    } else if (opts.ref) {
      const rect = await callPage(pageTargetRect, opts.ref, Number(opts.nth) || 0);
      params = {
        ...params, captureBeyondViewport: true,
        clip: { x: Math.max(0, rect.x - 4), y: Math.max(0, rect.y - 4), width: Math.max(1, Math.ceil(rect.w + 8)), height: Math.max(1, Math.ceil(rect.h + 8)), scale: 1 },
      };
    }
    const res = await state.cdp.send('Page.captureScreenshot', params, 30000);
    const buf = Buffer.from(res.data, 'base64');
    // PNG IHDR width/height (bytes 16..23)
    let width = 0, height = 0;
    if (buf.length >= 24) { width = buf.readUInt32BE(16); height = buf.readUInt32BE(20); }
    return { base64: res.data, width, height, bytes: buf.length };
  }

  function issueLine(i) {
    return `[${(i.level || 'info').toUpperCase()}] (${i.kind || i.type || 'issue'}) ${trunc(i.text || i.message || '', 500)}` + (i.url ? ' — ' + i.url : '');
  }

  function auditText(report) {
    const lines = [];
    lines.push('Audit: ' + report.url);
    if (report.title) lines.push('Title: ' + report.title);
    const c = report.counts;
    lines.push(`Issues: ${c.error} errors, ${c.warn} warnings, ${c.info} info (page ${c.page}, runtime ${c.runtime})`);
    const order = { error: 0, warn: 1, info: 2 };
    const sorted = report.issues.slice().sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
    const groups = new Map();
    for (const i of sorted) {
      const key = (i.severity || 'info') + '|' + (i.type || '') + '|' + (i.message || '');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    for (const group of groups.values()) {
      const i = group[0];
      const lvl = (i.severity || 'info').toUpperCase();
      let where = i.locator ? ' — ' + i.locator : '';
      if (group.length > 1) {
        const more = group.slice(1, 4).map((x) => x.locator).filter(Boolean);
        where += ` (+${group.length - 1} similar` + (more.length ? ': ' + more.join('; ') : '') + ')';
      }
      lines.push(`${lvl} [${i.type}] ${i.message}${where}`);
    }
    if (report.reportPath) lines.push('Report: ' + report.reportPath);
    return lines.join('\n');
  }

  const handlers = {
    async status() {
      const page = await getPageState();
      const data = {
        mode: cfg.mode, connected: state.connected,
        target: state.target ? { id: state.target.id, title: page.title || state.target.title || '', url: page.url || state.target.url || '' } : null,
        page, daemonPid: process.pid, chromePid: state.chromePid || 0, serverUrl: state.serverUrl || '',
        adb: cfg.adb || null, issues: runtimeIssueSummary(),
      };
      const lines = [
        'mode: ' + data.mode + (state.connected ? ' (connected)' : ' (DISCONNECTED)'),
        'page: ' + page.url + ' "' + (page.title || '') + '"',
        'viewport: ' + (page.viewport ? page.viewport.w + 'x' + page.viewport.h + ' scroll=(' + page.viewport.scrollX + ',' + page.viewport.scrollY + ')' : '?'),
        'runtime issues: ' + data.issues.errors + ' errors, ' + data.issues.warnings + ' warnings',
      ];
      if (data.adb) lines.push('adb: ' + data.adb.serial + ' pkg=' + data.adb.pkg + ' forward=' + data.adb.forwardPort + ' socket=' + data.adb.socket);
      return { text: lines.join('\n'), data };
    },
    async snapshot(args, flags) {
      const snap = await snapshot({ limit: flags.limit, maxText: flags['max-text'], full: flags.full, filter: flags.filter || '' });
      let txt = formatSnapshotText(snap);
      const iss = runtimeIssueSummary();
      if (iss.total) txt += '\nRuntime issues: ' + iss.errors + ' errors, ' + iss.warnings + ' warnings (run "errors")';
      return { text: txt, data: { ...snap, runtimeIssues: iss } };
    },
    async find(args, flags) {
      if (!args.length) throw new Error('find: pass text to search for');
      const q = args.join(' ');
      const snap = await snapshot({ limit: flags.limit || 50, maxText: flags['max-text'], full: flags.full, filter: q });
      const txt = 'Filter: ' + JSON.stringify(q) + '\n' + formatSnapshotText(snap);
      return { text: txt, data: snap };
    },
    async click(args, flags) {
      if (!args.length) throw new Error('click: pass ref (e12), css=..., text=..., or visible text');
      const target = args[0];
      const r = await doClick(target, { nth: flags.nth, wait: flags.wait, touch: flags.touch });
      const info = r.info;
      let txt = `clicked [${/^e\d+$/.test(target) ? target : target}] ${info.role} ${JSON.stringify(info.name)} @${r.x},${r.y}`;
      txt += '\nnow: ' + r.page.url + (r.page.title ? ' "' + r.page.title + '"' : '');
      let snapData;
      if (flags.snap) {
        snapData = await snapshot({ limit: flags.limit, maxText: flags['max-text'], full: flags.full });
        txt += '\n' + formatSnapshotText(snapData);
      }
      return { text: txt, data: { clicked: info, page: r.page, snapshot: snapData } };
    },
    async tap(args, flags) {
      const x = Number(args[0]), y = Number(args[1]);
      if (!isFinite(x) || !isFinite(y)) throw new Error('tap: pass x y in viewport CSS pixels');
      if (flags.touch) {
        await state.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }] });
        await state.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        await state.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
      }
      await settle(Number(flags.wait) || 150);
      const page = await getPageState();
      return { text: `tapped @${x},${y}\nnow: ${page.url} "${page.title || ''}"`, data: { x, y, page } };
    },
    async fill(args, flags) {
      if (args.length < 2) throw new Error('fill: pass <ref|selector> <text>');
      const target = args[0];
      const text = args[1];
      const nth = Number(flags.nth) || 0;
      const info = await callPage(pageFocus, target, nth, !!flags.append);
      const usedInsert = info.tag !== 'select';
      if (usedInsert) await state.cdp.send('Input.insertText', { text });
      await sleep(60);
      const res = await callPage(pageFillVerify, target, nth, text, !!flags.append, usedInsert);
      const page = await getPageState();
      const shownVal = /^e\d+$/.test(target) ? target : target;
      return {
        text: `filled ${shownVal} value=${JSON.stringify(res.actual)}\nnow: ${page.url} "${page.title || ''}"`,
        data: { target, value: res.actual, page },
      };
    },
    async press(args, flags) {
      if (!args.length) throw new Error('press: pass key (Enter, Tab, Escape, ArrowDown, or a single character)');
      const page = await doPress(args[0]);
      return { text: `pressed ${args[0]}\nnow: ${page.url} "${page.title || ''}" active=${page.active || '-'}`, data: { key: args[0], page } };
    },
    async scroll(args, flags) {
      let mode = 'by', a = 0, b = 0, target = '';
      if (!args.length) mode = 'noop';
      else if (args[0] === 'top' || args[0] === 'bottom') mode = args[0];
      else if (args[0] === 'to' || args[0] === 'to=') { mode = 'to'; target = args[1] || ''; if (!target) throw new Error('scroll to: pass ref/selector'); }
      else if (args.length === 1) { a = 0; b = Number(args[0]); }
      else { a = Number(args[0]); b = Number(args[1]); }
      if (mode === 'by' && (!isFinite(a) || !isFinite(b))) throw new Error('scroll: pass pixels or top|bottom|to <ref>');
      const pos = await callPage(pageScroll, mode, a, b, target, Number(flags.nth) || 0);
      return { text: `scroll: x=${pos.x} y=${pos.y} (doc height ${pos.docH}, viewport ${pos.h})`, data: pos };
    },
    async scrollto(args, flags) {
      if (!args.length) throw new Error('scrollto: pass ref/selector/text');
      const pos = await callPage(pageScroll, 'to', 0, 0, args[0], Number(flags.nth) || 0);
      await sleep(60);
      return { text: `scroll: x=${pos.x} y=${pos.y}`, data: pos };
    },
    async tap_coords(args, flags) { return handlers.tap(args, flags); },
    async wait(args) {
      const ms = Number(args[0] || 500);
      await sleep(Math.max(0, Math.min(60000, ms)));
      const page = await getPageState();
      return { text: `waited ${ms}ms\nnow: ${page.url} "${page.title || ''}"`, data: { waited: ms, page } };
    },
    async 'wait-for'(args, flags) {
      if (!args.length) throw new Error('wait-for: pass ref/selector/text');
      const target = args[0];
      const timeout = Number(flags.timeout) || 5000;
      const deadline = Date.now() + timeout;
      let lastErr = '';
      while (Date.now() < deadline) {
        try {
          const info = await callPage(pageTargetInfo, target, Number(flags.nth) || 0);
          return { text: `found: ${info.role} ${JSON.stringify(info.name)} @${Math.round(info.x)},${Math.round(info.y)}`, data: info };
        } catch (e) { lastErr = e.message; }
        await sleep(150);
      }
      throw new Error('wait-for timeout (' + timeout + 'ms): ' + lastErr);
    },
    async goto(args) {
      if (!args.length) throw new Error('goto/navigate: pass URL or path');
      let cur = state.currentUrl;
      try { cur = await evaluate('location.href', { timeout: 800 }); } catch {}
      let url;
      try { url = new URL(args[0], cur || 'http://127.0.0.1/').href; } catch { throw new Error('bad URL: ' + args[0]); }
      await navigateAndWait(url, 150);
      const page = await getPageState();
      return { text: `navigated: ${page.url} "${page.title || ''}"`, data: page };
    },
    async reload() {
      await ensureConnected();
      await state.cdp.send('Page.reload', { ignoreCache: false });
      await settle(180);
      const page = await getPageState();
      return { text: `reloaded: ${page.url} "${page.title || ''}"`, data: page };
    },
    async back() {
      await evaluate('history.back()');
      await settle(250);
      const page = await getPageState();
      return { text: `back: ${page.url} "${page.title || ''}"`, data: page };
    },
    async screenshot(args, flags) {
      await ensureConnected();
      const shot = await takeScreenshotData({ full: !!flags.full, ref: args[0] || flags.ref || '', nth: flags.nth });
      return { screenshot: { ...shot, defaultName: 'shot-' + stamp() + '.png' } };
    },
    async eval(args) {
      if (!args.length) throw new Error('eval: pass a JavaScript expression');
      const expr = args.join(' ');
      const res = await rawEvaluate(expr, { returnByValue: false });
      if (res.exceptionDetails) {
        const d = res.exceptionDetails;
        const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'evaluation failed';
        throw new Error(String(text).split('\n')[0]);
      }
      const r = res.result || {};
      let text;
      if (Object.prototype.hasOwnProperty.call(r, 'value')) {
        text = typeof r.value === 'string' ? r.value : JSON.stringify(r.value, null, 2);
      } else {
        text = r.description || r.type || 'undefined';
      }
      if (text.length > 12000) text = text.slice(0, 12000) + '\n… (truncated)';
      return { text, data: { value: Object.prototype.hasOwnProperty.call(r, 'value') ? r.value : undefined, type: r.type } };
    },
    async logs(args, flags) {
      const limit = Number(flags.limit) || 50;
      let list = state.logs.slice();
      if (flags.level) list = list.filter((l) => l.level === flags.level);
      if (flags.kind) list = list.filter((l) => l.kind === flags.kind);
      list = list.slice(-limit);
      if (flags.clear) { state.logs = []; }
      const lines = list.map((l) => `[${(l.level || 'log').toUpperCase()}] ${l.kind}: ${trunc(l.text, 500)}` + (l.url && !l.text.includes(l.url) ? ' — ' + l.url : ''));
      return { text: lines.length ? lines.join('\n') : '(no logs)', data: list };
    },
    async errors(args, flags) {
      const limit = Number(flags.limit) || 50;
      const list = state.issues.slice(-limit);
      if (flags.clear) { state.issues = []; }
      const text = list.length ? list.map(issueLine).join('\n') : '(no errors)';
      return { text, data: list };
    },
    async network(args, flags) {
      const limit = Number(flags.limit) || 50;
      let list = state.requestLog.slice();
      if (flags.failed) list = list.filter((r) => r.failed || r.status >= 400);
      list = list.slice(-limit);
      if (flags.clear) { state.requestLog = []; state.requests.clear(); }
      const lines = list.map((r) => `${r.method || 'GET'} ${r.failed ? 'FAIL' : (r.status || '?')} ${r.type || ''} ${trunc(r.url, 200)}` + (r.error ? ' [' + r.error + ']' : ''));
      return { text: lines.length ? lines.join('\n') : '(no requests)', data: list };
    },
    async audit(args, flags) {
      await ensureConnected();
      const page = await callPage(pageAudit, { minTap: Number(flags['tap-min']) || 44 });
      const runtime = state.issues.slice();
      const issues = page.issues.map((i) => ({ ...i, source: 'page' }));
      for (const r of runtime) issues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
      const counts = { error: 0, warn: 0, info: 0, page: page.issues.length, runtime: runtime.length };
      for (const i of issues) { if (i.severity === 'error') counts.error++; else if (i.severity === 'warn') counts.warn++; else counts.info++; }
      ensureDir(AUDITS_DIR);
      const file = path.join(AUDITS_DIR, 'audit-' + stamp() + '.json');
      const report = { url: page.url, title: page.title, stats: page.stats, counts, issues, reportPath: path.relative(REPO, file) };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      return { text: auditText(report), data: report };
    },
    async explore(args, flags) {
      await ensureConnected();
      const maxPages = Number(flags['max-pages'] ?? args[0] ?? 12) || 12;
      const startUrl = (await getPageState()).url;
      let origin;
      try { origin = new URL(startUrl).origin; } catch { throw new Error('explore: current page has no http(s) URL'); }
      const queue = [startUrl];
      const visited = new Set();
      const pages = [];
      let first = true;
      while (queue.length && pages.length < maxPages) {
        const raw = queue.shift();
        const url = raw.split('#')[0];
        if (visited.has(url)) continue;
        visited.add(url);
        const mark = state.issues.length;
        let err = '';
        try {
          if (!first) await navigateAndWait(url, 180);
          else { await settle(120); }
          first = false;
          const info = await callPage(pageState);
          const links = await callPage(pageLinks);
          const checks = await callPage(pageAudit, { minTap: Number(flags['tap-min']) || 44 });
          await sleep(80);
          const pageRuntime = state.issues.slice(mark);
          const issues = checks.issues.map((i) => ({ ...i, source: 'page' }));
          for (const r of pageRuntime) issues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
          const counts = { error: 0, warn: 0, info: 0 };
          for (const i of issues) { if (i.severity === 'error') counts.error++; else if (i.severity === 'warn') counts.warn++; else counts.info++; }
          let shot = '';
          if (flags.shots) {
            const s = await takeScreenshotData({});
            ensureDir(SHOTS_DIR);
            const f = path.join(SHOTS_DIR, 'explore-' + String(pages.length + 1).padStart(2, '0') + '-' + stamp() + '.png');
            fs.writeFileSync(f, Buffer.from(s.base64, 'base64'));
            shot = path.relative(REPO, f);
          }
          pages.push({ url: info.url, title: info.title, bodyClass: info.bodyClass, counts, issues, links: links.map((l) => l.href), screenshot: shot });
          for (const l of links) {
            try {
              const u = new URL(l.href);
              if (u.origin !== origin) continue;
              const clean = u.href.split('#')[0];
              if (!visited.has(clean) && !queue.includes(clean) && queue.length < maxPages * 8) queue.push(clean);
            } catch {}
          }
          if (pages.length && pages.length % 3 === 0) console.error('[explore] visited ' + pages.length + ' pages, queue ' + queue.length);
        } catch (e) {
          pages.push({ url, title: '', error: e.message, counts: { error: 1, warn: 0, info: 0 }, issues: [{ severity: 'error', type: 'navigation', message: e.message, locator: url, source: 'runtime' }], links: [] });
          first = false;
        }
      }
      try { await navigateAndWait(startUrl, 100); } catch {}
      const totals = { error: 0, warn: 0, info: 0 };
      for (const p of pages) for (const k of ['error', 'warn', 'info']) totals[k] += p.counts[k] || 0;
      ensureDir(AUDITS_DIR);
      const file = path.join(AUDITS_DIR, 'explore-' + stamp() + '.json');
      const report = { startUrl, pages, totals, reportPath: path.relative(REPO, file) };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      const lines = ['Explore: ' + startUrl + ' (' + pages.length + ' pages, ' + totals.error + ' errors, ' + totals.warn + ' warnings)'];
      for (const p of pages) {
        lines.push((p.error ? '✗ ' : (p.counts.error ? '✗ ' : '✓ ')) + p.url + (p.title ? ' "' + p.title + '"' : '') + ' — ' + p.counts.error + 'E/' + p.counts.warn + 'W' + (p.screenshot ? ' · ' + p.screenshot : ''));
        for (const i of p.issues.filter((x) => x.severity === 'error').slice(0, 3)) lines.push('    ' + issueLine({ level: 'error', kind: i.type, text: i.message, url: i.locator && /^https?:/.test(i.locator) ? i.locator : '' }));
      }
      lines.push('Report: ' + report.reportPath);
      return { text: lines.join('\n'), data: report };
    },
  };

  handlers.tapcoords = handlers.tap;
  handlers.tap_coords = handlers.tap;
  handlers.navigate = handlers.goto;
  handlers.scrollto_ref = handlers.scrollto;

  async function handleCommand(cmd, args, flags) {
    await ensureConnected(5000);
    const fn = handlers[cmd];
    if (!fn) throw new Error('unknown command: ' + cmd + ' (run with --help)');
    return fn(args || [], flags || {});
  }

  async function shutdown() {
    if (state.closing) return;
    state.closing = true;
    try { if (state.server) await new Promise((res) => state.server.close(res)); } catch {}
    try {
      if (state.cdp && state.connected && cfg.mode === 'browser') {
        await state.cdp.send('Browser.close', {}, 1200);
      }
    } catch {}
    try { if (state.cdp) state.cdp.close(); } catch {}
    await sleep(120);
    if (state.chromeProc) {
      try { state.chromeProc.kill(); } catch {}
    }
    if (state.chromePid) killTree(state.chromePid);
    if (state.profileDir) { try { fs.rmSync(state.profileDir, { recursive: true, force: true }); } catch {} }
    if (state.session && state.session.pid === process.pid) removeSession();
    process.exit(0);
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('exit', () => { try { if (state.chromePid) killTree(state.chromePid); } catch {} });
  process.on('uncaughtException', (e) => {
    try { fs.appendFileSync(LOG_FILE, '[uncaught] ' + (e && e.stack || e) + '\n'); } catch {}
    shutdown();
  });
  process.on('unhandledRejection', (e) => {
    try { fs.appendFileSync(LOG_FILE, '[unhandled] ' + (e && e.stack || e) + '\n'); } catch {}
  });

  try {
    if (cfg.mode === 'browser') {
      const root = cfg.root ? path.resolve(cfg.root) : (fs.existsSync(path.join(REPO, 'dist', 'site', 'index.html')) ? path.join(REPO, 'dist', 'site') : REPO);
      state.server = await startStaticServer(root);
      const port = state.server.address().port;
      const page = cfg.page || '/index.html';
      state.serverUrl = 'http://127.0.0.1:' + port + (page.startsWith('/') ? page : '/' + page);
      if (cfg.url) {
        // User-provided URL: no need for local server, but keep it harmless.
        state.serverUrl = cfg.url;
      }
      state.profileDir = path.join(STATE_DIR, 'profile-' + process.pid);
      const launched = await launchChrome(cfg, state.profileDir);
      state.chromeProc = launched.proc;
      state.chromePid = launched.proc.pid;
      state.cdpBase = 'http://127.0.0.1:' + launched.port;
      await connectCdp();
      await navigateAndWait(state.serverUrl, 250);
    } else {
      state.cdpBase = cfg.cdpUrl;
      if (!state.cdpBase) throw new Error('missing CDP URL');
      await connectCdp();
      await settle(100);
    }

    const token = crypto.randomBytes(16).toString('hex');
    const httpServer = http.createServer(async (req, res) => {
      try {
        if (req.method === 'POST' && req.url === '/shutdown') {
          if (req.headers['x-aidebug-token'] !== token) { res.writeHead(403); res.end(JSON.stringify({ ok: false, error: 'forbidden' })); return; }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          setTimeout(shutdown, 50);
          return;
        }
        if (req.method !== 'POST' || req.url !== '/cmd') { res.writeHead(404); res.end(JSON.stringify({ ok: false, error: 'not found' })); return; }
        if (req.headers['x-aidebug-token'] !== token) { res.writeHead(403); res.end(JSON.stringify({ ok: false, error: 'forbidden' })); return; }
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        let out;
        try {
          const result = await handleCommand(body.cmd, body.args, body.flags);
          out = { ok: true, result };
        } catch (e) {
          out = { ok: false, error: e && e.message ? e.message : String(e) };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        try { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) })); } catch {}
      }
    });
    await new Promise((resolve, reject) => { httpServer.on('error', reject); httpServer.listen(0, '127.0.0.1', resolve); });
    const port = httpServer.address().port;
    state.session = {
      version: 1, status: 'ready', mode: cfg.mode || 'browser',
      port, token, pid: process.pid, startedAt: new Date().toISOString(),
      chromePid: state.chromePid || 0, profileDir: state.profileDir || '',
      root: cfg.root || '', url: state.serverUrl || '',
      adb: cfg.adb || null,
    };
    writeJsonAtomic(SESSION_FILE, state.session);
    try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ready pid=${process.pid} mode=${cfg.mode} port=${port} cdp=${state.cdpBase}\n`); } catch {}
  } catch (e) {
    try {
      fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] start error: ${e && e.stack || e}\n`);
      writeJsonAtomic(SESSION_FILE, { version: 1, status: 'error', error: String(e && e.message || e), pid: process.pid });
    } catch {}
    try { if (state.chromePid) killTree(state.chromePid); } catch {}
    try { if (state.server) state.server.close(); } catch {}
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// CLI commands: start / android

function spawnDaemon(cfg) {
  ensureDir(STATE_DIR);
  const cfgPath = path.join(STATE_DIR, 'daemon-config-' + Date.now() + '.json');
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const logFd = fs.openSync(LOG_FILE, 'a');
  const child = spawn(process.execPath, [__filename, '__daemon', cfgPath], {
    cwd: REPO, detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true,
  });
  child.unref();
  try { fs.closeSync(logFd); } catch {}
  return child.pid;
}

async function waitForReady(timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const s = readSession();
    if (s && s.status === 'ready') return s;
    if (s && s.status === 'error') throw new Error(s.error || 'daemon failed to start');
    await sleep(120);
  }
  let tail = '';
  try { tail = fs.readFileSync(LOG_FILE, 'utf8').trim().split(/\r?\n/).slice(-4).join(' | '); } catch {}
  throw new Error('timeout waiting for daemon' + (tail ? ': ' + tail : ''));
}

async function stopExistingQuietly() {
  const s = readSession();
  if (!s) return;
  if (s.port && s.pid) {
    try { await httpJson(`http://127.0.0.1:${s.port}/shutdown`, { method: 'POST', headers: { 'x-aidebug-token': s.token || '' } }, 2000); } catch {}
  }
  await sleep(200);
  if (isAlive(s.pid)) killTree(s.pid);
  if (s.adb && s.adb.serial && s.adb.forwardPort) {
    try { spawnSync(s.adb.adb || 'adb', ['-s', s.adb.serial, 'forward', '--remove', 'tcp:' + s.adb.forwardPort], { stdio: 'ignore' }); } catch {}
  }
  removeSession();
}

async function cmdStart(args, flags) {
  await stopExistingQuietly();
  cleanupProfiles();
  const cfg = {
    mode: 'browser',
    root: flags.root ? path.resolve(process.cwd(), flags.root) : '',
    url: flags.url || '',
    page: flags.page || '/index.html',
    chromePath: flags.chrome || '',
    headless: !flags.headed,
    width: flags.desktop ? 1280 : Number(flags.width) || 412,
    height: flags.desktop ? 900 : Number(flags.height) || 915,
    scale: Number(flags.scale) || (flags.desktop ? 1 : 2),
    mobile: !flags.desktop,
    touch: !!flags.touch || !!flags.app || !!flags.mobile,
    app: !!flags.app,
    standalone: !!flags.app || !!flags.standalone,
    tauri: !!flags.tauri,
    noSandbox: !!flags['no-sandbox'],
    adb: null,
  };
  if (flags.mobile) { cfg.width = Number(flags.width) || 412; cfg.height = Number(flags.height) || 915; cfg.mobile = true; }
  const pid = spawnDaemon(cfg);
  try {
    const s = await waitForReady(25000);
    console.log(`ai-debug: session started (${s.mode}, daemon pid ${s.pid})`);
    console.log('url: ' + (s.url || 'about:blank'));
    console.log('next: node tools/ai-debug.mjs snapshot');
  } catch (e) {
    if (isAlive(pid)) killTree(pid);
    removeSession();
    fatal(e.message);
  }
}

function adbRun(adb, serial, args, opts = {}) {
  const full = serial ? ['-s', serial, ...args] : args;
  const r = spawnSync(adb, full, { encoding: 'utf8', timeout: opts.timeout || 15000, windowsHide: true });
  return { status: r.status == null ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}

async function cmdAndroid(args, flags) {
  const pkg = flags.pkg || 'by.blank';
  let adb = flags.adb || process.env.ADB || 'adb';
  if (!flags.adb && process.env.ADB === undefined) {
    const winAdb = 'D:\\GitHub\\_tools\\Android\\Sdk\\platform-tools\\adb.exe';
    if (process.platform === 'win32' && fs.existsSync(winAdb)) adb = winAdb;
  }
  const v = adbRun(adb, '', ['version']);
  if (v.status !== 0) fatal('adb not found (' + adb + '); pass --adb <path>');
  const devOut = adbRun(adb, '', ['devices']);
  const devices = devOut.stdout.split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2 && p[1] === 'device').map((p) => p[0]);
  if (!devices.length) fatal('no adb devices connected (enable USB debugging and unlock the phone)');
  let serial = flags.serial || args[0] || '';
  if (!serial) serial = devices[0];
  if (!devices.includes(serial)) fatal('device "' + serial + '" not found; connected: ' + devices.join(', '));
  const run = (a, opts) => adbRun(adb, serial, a, opts);
  const pkgPath = run(['shell', 'pm', 'path', pkg]);
  if (!pkgPath.stdout.trim()) fatal('package "' + pkg + '" is not installed on ' + serial + ' (pass --pkg)');

  // Remove any previous forwarded port/session.
  await stopExistingQuietly();
  cleanupProfiles();
  const fwdPort = Number(flags.port) || 9223;
  const markerDir = `/sdcard/Android/data/${pkg}/files`;
  const marker = markerDir + '/webview_debug';
  const hadMarker = run(['shell', `[ -f '${marker}' ] && echo 1 || echo 0`]).stdout.trim() === '1';
  run(['shell', `mkdir -p '${markerDir}' 2>/dev/null; touch '${marker}' 2>/dev/null`]);
  const hasMarker = run(['shell', `[ -f '${marker}' ] && echo 1 || echo 0`]).stdout.trim() === '1';
  if (!hasMarker) fatal('cannot create debug marker ' + marker + ' (adb shell has no write access to the app files dir)');
  if (!flags['no-launch']) {
    const pidNow = run(['shell', 'pidof ' + pkg]).stdout.trim();
    if (pidNow) run(['shell', 'am', 'force-stop', pkg]);
    const comp = run(['shell', 'cmd', 'package', 'resolve-activity', '--brief', pkg]).stdout.trim().split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes('/')).pop();
    if (comp) run(['shell', 'am', 'start', '-n', comp]);
    else run(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
    await sleep(900);
  }
  let pid = '';
  for (let i = 0; i < 40 && !pid; i++) {
    pid = run(['shell', 'pidof ' + pkg]).stdout.trim().split(/\s+/)[0] || '';
    if (!pid) await sleep(250);
  }
  if (!pid) fatal('app ' + pkg + ' is not running; launch it once and retry');
  await sleep(700);

  // Locate the WebView devtools abstract socket in /proc/net/unix.
  let socket = '';
  const unix = run(['shell', 'cat /proc/net/unix 2>/dev/null']).stdout;
  const names = [];
  for (const line of unix.split(/\r?\n/)) {
    const m = line.match(/(@?[\w./-]*devtools_remote[\w.-]*)\s*$/);
    if (m) names.push(m[1].replace(/^@/, ''));
  }
  const uniq = [...new Set(names)];
  socket = uniq.find((n) => n.endsWith('_' + pid) && n.includes('webview')) ||
    uniq.find((n) => n.endsWith('_' + pid)) || uniq.find((n) => n.includes('webview')) || '';
  if (!socket) socket = 'webview_devtools_remote_' + pid;
  run(['forward', '--remove', 'tcp:' + fwdPort]);
  const fwd = run(['forward', 'tcp:' + fwdPort, 'localabstract:' + socket]);
  if (fwd.status !== 0) {
    run(['shell', 'am', 'force-stop', pkg]);
    fatal('adb forward failed: ' + (fwd.stderr || fwd.stdout).trim() + ' (socket ' + socket + ')');
  }
  const cdpUrl = 'http://127.0.0.1:' + fwdPort;
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await httpJson(cdpUrl + '/json/list', {}, 1500); break; } catch { await sleep(250); }
  }
  if (!targets || !Array.isArray(targets) || !targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) {
    run(['forward', '--remove', 'tcp:' + fwdPort]);
    if (!hadMarker) {
      fatal('WebView debug target not found. The installed APK probably lacks the marker-gated debug patch: rebuild the APK via the "Build Android APK" workflow, reinstall, and retry. ' +
        'Socket tried: ' + socket + '; adb forward --list: ' + run(['forward', '--list']).stdout.trim().split(/\r?\n/).join('; '));
    }
    fatal('WebView debug target not found (app foreground? tried socket ' + socket + '). ' +
      'Make sure the APK includes tools/patch_android_webview_debug.py, the app is foreground, and retry. ' +
      'Sockets seen: ' + (uniq.join(', ') || 'none'));
  }
  const cfg = {
    mode: 'android', cdpUrl, width: 0, height: 0, scale: 1, mobile: true, touch: true,
    app: false, standalone: false, tauri: false,
    adb: { adb, serial, pkg, forwardPort: fwdPort, socket },
  };
  const dpid = spawnDaemon(cfg);
  try {
    const s = await waitForReady(15000);
    s.adb = cfg.adb;
    writeJsonAtomic(SESSION_FILE, s);
    console.log(`ai-debug: attached to ${serial} ${pkg} (pid ${pid}, socket ${socket}, forward ${fwdPort})`);
    console.log('next: node tools/ai-debug.mjs snapshot');
  } catch (e) {
    if (isAlive(dpid)) killTree(dpid);
    run(['forward', '--remove', 'tcp:' + fwdPort]);
    removeSession();
    fatal(e.message);
  }
}

function help() {
  console.log(`ai-debug - inspect/control/audit web apps and Android WebView via CDP

Usage:
  node tools/ai-debug.mjs <command> [args] [--flags]

Sessions:
  start [--app] [--desktop] [--headed] [--url URL] [--root DIR] [--chrome PATH]
        [--width N --height N --scale N] [--standalone] [--tauri]
                                serve repo + launch headless Chrome (default mobile 412x915)
                                --app = mobile + standalone PWA emulation (body.is-app)
  android [--serial S] [--pkg by.blank] [--port 9223] [--adb PATH] [--no-launch]
                                create webview_debug marker, launch app, adb forward, attach CDP
  stop                          stop session (daemon, Chrome, adb forward)
  status                        connection, page, viewport, runtime issue counts

Inspection:
  snapshot [--full] [--limit N] [--max-text N] [--filter TEXT]
                                compact numbered UI map with refs (e1, e2, ...)
  find <text>                   like snapshot, filtered by text
  screenshot [path] [--full] [--ref eN]
  eval <js>                     evaluate JavaScript in the page
  errors [--limit N] [--clear]  runtime/console/network errors
  logs [--level error|warn|info|log] [--limit N] [--clear]
  network [--failed] [--limit N] [--clear]

Actions (refs are fresh after each snapshot/find):
  click <eN|css=...|text=...|text> [--nth N] [--touch] [--snap] [--wait MS]
  tap <x> <y> [--touch]
  fill <eN|css=...> <text> [--append]
  press <Enter|Tab|Escape|ArrowDown|...|char>
  scroll [<dy> | <dx> <dy> | top | bottom | to <ref>]
  scrollto <ref>
  wait <ms> | wait-for <ref|text> [--timeout MS]
  goto <url|path>
  reload | back

Automated checks:
  audit [--tap-min 44] [--json]  broken images, overflow, clipped text, tiny targets, unlabeled controls, duplicate ids + runtime errors
  explore [--max-pages 12] [--shots] [--json]   crawl same-origin links, audit each page

Global: --json prints structured JSON for most commands. Stdlib only; Node 22+.
`);
}

if (process.argv[2] === '__daemon') {
  await runDaemon(process.argv[3]);
} else {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    help();
    process.exit(0);
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    console.log('ai-debug 1.0.0');
    process.exit(0);
  }
  const { args, flags } = parseArgv(argv);
  const cmd = args.shift();
  try {
    if (cmd === 'start') await cmdStart(args, flags);
    else if (cmd === 'stop') await stopSession();
    else if (cmd === 'android') await cmdAndroid(args, flags);
    else await callDaemon(cmd, args, flags);
  } catch (e) {
    fatal(e && e.message ? e.message : String(e));
  }
}
