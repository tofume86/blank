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
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(__filename), '..');
const STATE_DIR = path.join(REPO, '.aidebug');
const SESSION_FILE = path.join(STATE_DIR, 'session.json');
const LOG_FILE = path.join(STATE_DIR, 'daemon.log');
const SHOTS_DIR = path.join(STATE_DIR, 'screens');
const AUDITS_DIR = path.join(STATE_DIR, 'audits');
const REPORTS_DIR = path.join(STATE_DIR, 'reports');
const BUGS_DIR = path.join(STATE_DIR, 'bugs');
const VISUAL_DIR = path.join(STATE_DIR, 'visual');

const BOOL_FLAGS = new Set([
  'json', 'full', 'snap', 'touch', 'clear', 'failed', 'headed', 'mobile', 'desktop',
  'app', 'standalone', 'tauri', 'shots', 'no-shot', 'no-launch', 'restart', 'no-restart',
  'all', 'help', 'version', 'quiet', 'append', 'no-sandbox',
  'exact', 'regex', 'annotate', 'strict', 'keep-going', 'both-themes', 'since-mark',
  'in-view', 'links', 'no-links', 'junit', 'dark', 'android', 'announce',
  'coverage', 'gc', 'sample', 'no-nav', 'secure', 'http-only', 'reload', 'no-ax',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function makeRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

// ---------------------------------------------------------------------------
// Minimal PNG decode/encode (8-bit, non-interlaced) for --compare

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('baseline is not a PNG image');
  }
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (!width || !height) throw new Error('bad PNG (no IHDR)');
  if (bitDepth !== 8 || interlace !== 0) throw new Error('only 8-bit non-interlaced PNG is supported');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error('unsupported PNG color type ' + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const row = new Uint8Array(stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    for (let x = 0; x < stride; x++) {
      const cur = raw[p++];
      const left = x >= channels ? row[x - channels] : 0;
      const up = prev[x];
      const upLeft = x >= channels ? prev[x - channels] : 0;
      let val;
      if (filter === 0) val = cur;
      else if (filter === 1) val = cur + left;
      else if (filter === 2) val = cur + up;
      else if (filter === 3) val = cur + ((left + up) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(up - upLeft), pb = Math.abs(left - upLeft), pc = Math.abs(left + up - 2 * upLeft);
        val = cur + ((pa <= pb && pa <= pc) ? left : (pb <= pc ? up : upLeft));
      } else throw new Error('bad PNG filter ' + filter);
      row[x] = val & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (channels === 4) { out[o] = row[x * 4]; out[o + 1] = row[x * 4 + 1]; out[o + 2] = row[x * 4 + 2]; out[o + 3] = row[x * 4 + 3]; }
      else if (channels === 3) { out[o] = row[x * 3]; out[o + 1] = row[x * 3 + 1]; out[o + 2] = row[x * 3 + 2]; out[o + 3] = 255; }
      else if (channels === 2) { out[o] = out[o + 1] = out[o + 2] = row[x * 2]; out[o + 3] = row[x * 2 + 1]; }
      else { out[o] = out[o + 1] = out[o + 2] = row[x]; out[o + 3] = 255; }
    }
    row.copy ? row.copy(prev) : prev.set(row);
  }
  return { width, height, data: out };
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function comparePng(newBuf, baseBuf, { tolerance = 24 } = {}) {
  const a = decodePng(newBuf), b = decodePng(baseBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, width: a.width, height: a.height, baseWidth: b.width, baseHeight: b.height, ratio: 1, diffBuf: null };
  }
  const n = a.width * a.height;
  const diff = new Uint8Array(n * 4);
  let changed = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]), Math.abs(a.data[o + 3] - b.data[o + 3]));
    if (d > tolerance) changed++;
    const g = Math.round((0.299 * a.data[o] + 0.587 * a.data[o + 1] + 0.114 * a.data[o + 2]) * 0.25 + 140);
    if (d > tolerance) { diff[o] = 255; diff[o + 1] = 32; diff[o + 2] = 32; diff[o + 3] = 255; }
    else { diff[o] = diff[o + 1] = diff[o + 2] = g; diff[o + 3] = 255; }
  }
  const ratio = n ? changed / n : 0;
  return { sameSize: true, width: a.width, height: a.height, changedPixels: changed, totalPixels: n, ratio, diffBuf: encodePng(a.width, a.height, diff) };
}

function encodeGif(frames, width, height, delayCs) {
  // Fixed 6x6x6 web-safe global palette (216 colors, indices rounded to 51).
  const palette = Buffer.alloc(256 * 3);
  for (let i = 0; i < 256; i++) {
    if (i < 216) {
      palette[i * 3] = Math.floor(i / 36) * 51;
      palette[i * 3 + 1] = (Math.floor(i / 6) % 6) * 51;
      palette[i * 3 + 2] = (i % 6) * 51;
    } else {
      palette[i * 3] = palette[i * 3 + 1] = palette[i * 3 + 2] = 0;
    }
  }
  function lzw(indices) {
    const minCodeSize = 8;
    const clearCode = 256, eoiCode = 257;
    let codeSize = 9, nextCode = 258;
    let dict = new Map();
    let bitBuf = 0, bitCount = 0;
    const out = [];
    const emit = (code) => {
      bitBuf |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) { out.push(bitBuf & 0xff); bitBuf >>>= 8; bitCount -= 8; }
    };
    emit(clearCode);
    if (!indices.length) { emit(eoiCode); return pack(); }
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          dict.set(key, nextCode);
          nextCode++;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          emit(clearCode);
          dict = new Map();
          codeSize = 9;
          nextCode = 258;
        }
        prefix = k;
      }
    }
    emit(prefix);
    emit(eoiCode);
    if (bitCount > 0) out.push(bitBuf & 0xff);
    return pack();
    function pack() {
      const bytes = [minCodeSize];
      for (let i = 0; i < out.length; i += 255) {
        const chunk = out.slice(i, i + 255);
        bytes.push(chunk.length, ...chunk);
      }
      bytes.push(0);
      return Uint8Array.from(bytes);
    }
  }
  const parts = [];
  const u16 = (v) => Buffer.from([v & 0xff, (v >> 8) & 0xff]);
  parts.push(Buffer.from('GIF89a', 'ascii'));
  parts.push(u16(width), u16(height), Buffer.from([0x80 | 0x70 | 0x07, 0, 0]));
  parts.push(palette);
  parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'ascii'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
  for (const rgba of frames) {
    const indices = new Uint8Array(width * height);
    for (let i = 0, o = 0; i < indices.length; i++, o += 4) {
      const r = Math.round(rgba[o] / 51), g = Math.round(rgba[o + 1] / 51), b = Math.round(rgba[o + 2] / 51);
      indices[i] = r * 36 + g * 6 + b;
    }
    parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x04]), u16(delayCs), Buffer.from([0x00, 0x00]));
    parts.push(Buffer.from([0x2c]), u16(0), u16(0), u16(width), u16(height), Buffer.from([0x00]));
    parts.push(Buffer.from(lzw(indices)));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

async function callDaemon(cmd, args, flags, timeoutMs = 120000) {
  const session = readSession();
  if (!session || session.status !== 'ready') {
    fatal('no active session; run "node tools/ai-debug.mjs start --app" (or "android --serial ...") first');
  }
  let sendArgs = cmd === 'screenshot' && args.length && !args[0].startsWith('--') ? args.slice(1) : args.slice();
  if (cmd === 'record' && sendArgs[0] === 'on' && sendArgs[1]) sendArgs[1] = path.resolve(process.cwd(), sendArgs[1]);
  let sendFlags = { ...flags };
  if (['perf', 'profile', 'trace', 'coverage', 'a11y', 'bugtest', 'visual'].includes(cmd)) {
    for (const k of ['save', 'compare', 'out', 'allowlist', 'known', 'corpus', 'axe']) {
      if (typeof sendFlags[k] === 'string') sendFlags[k] = path.resolve(process.cwd(), sendFlags[k]);
    }
  }
  let res;
  try {
    res = await httpJson(`http://127.0.0.1:${session.port}/cmd`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aidebug-token': session.token },
      body: JSON.stringify({ cmd, args: sendArgs, flags: sendFlags }),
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
    if (flags.compare) {
      const basePath = path.resolve(process.cwd(), String(flags.compare));
      let baseBuf;
      try { baseBuf = fs.readFileSync(basePath); } catch (e) { fatal('compare baseline not found: ' + basePath); }
      const limitPercent = Number(flags.threshold ?? 0.5);
      const cmp = comparePng(buf, baseBuf, { tolerance: Number(flags.tolerance) || 24 });
      const diffPercent = cmp.ratio * 100;
      const pass = cmp.sameSize && diffPercent <= limitPercent;
      let diffPath = '';
      if (!pass && cmp.diffBuf) {
        diffPath = path.join(SHOTS_DIR, 'diff-' + stamp() + '.png');
        ensureDir(SHOTS_DIR);
        fs.writeFileSync(diffPath, cmp.diffBuf);
      }
      info.compare = {
        baseline: basePath, pass, diffPercent: Math.round(diffPercent * 1000) / 1000,
        thresholdPercent: limitPercent, sameSize: cmp.sameSize, changedPixels: cmp.changedPixels || 0,
        diffPath: diffPath || undefined,
      };
      if (!flags.json) {
        console.log(`compare: ${pass ? 'PASS' : 'FAIL'} diff=${info.compare.diffPercent.toFixed(3)}% (limit ${limitPercent}%)` +
          (cmp.sameSize ? '' : ` size ${cmp.width}x${cmp.height} vs baseline ${cmp.baseWidth}x${cmp.baseHeight}`) +
          (diffPath ? `\ndiff image: ${diffPath}` : ''));
      }
      if (!pass) process.exitCode = 1;
    }
    if (flags.json) console.log(JSON.stringify(info, null, 2));
    else {
      console.log(`screenshot: ${file} (${info.width}x${info.height}, ${info.bytes} bytes)`);
    }
    return;
  }
  if (flags.json) {
    console.log(JSON.stringify(result.data !== undefined ? result.data : result, null, 2));
  } else if (result.text !== undefined) {
    console.log(result.text);
  } else {
    console.log(JSON.stringify(result));
  }
  if (result.data && result.data.passed === false) process.exitCode = 1;
  if (result.exitCode) process.exitCode = result.exitCode;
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
  const st = window[KEY] || (window[KEY] = { refs: new Map(), byEl: new WeakMap(), seq: 0 });
  if (!st.byEl) st.byEl = new WeakMap();
  if (!st.refs) st.refs = new Map();
  if (!st.seq) st.seq = 0;
  for (const [k, el] of Array.from(st.refs.entries())) {
    if (!el || !el.isConnected) st.refs.delete(k);
  }
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const maxText = Math.max(20, Number(opts.maxText) || 140);
  const limit = Math.max(1, Number(opts.limit) || 300);
  const offset = Math.max(0, Number(opts.offset) || 0);
  const roleFilter = opts.role ? String(opts.role).toLowerCase() : '';
  const filter = opts.filter ? String(opts.filter).toLowerCase() : '';
  const withinRoot = opts.within ? pageResolve(opts.within, Number(opts.nth) || 0) : document.body;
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
  if (!withinRoot || !body) {
    return { url: location.href, title: document.title, viewport: { w: window.innerWidth, h: window.innerHeight, scrollX: 0, scrollY: 0, docW: 0, docH: 0 }, bodyClass: '', items: [], total: 0, offset: 0, shown: 0, truncated: false };
  }
  const root = withinRoot === body ? body : withinRoot;
  const els = root === body ? body.querySelectorAll('*') : [root, ...root.querySelectorAll('*')];
  const seenText = new Set();
  for (const el of els) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template' || tag === 'link' || tag === 'meta' || tag === 'br' || tag === 'hr') continue;
    if (el === body) continue;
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
    if (roleFilter && role !== roleFilter) continue;
    const name = truncName(rawName(el));
    const r = el.getBoundingClientRect();
    const off = r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth;
    if (opts.inView && off) continue;
    if (role === 'text') {
      const key = Math.round(r.top / 2) + '|' + name;
      if (seenText.has(key)) continue;
      seenText.add(key);
    }
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const item = { role, name, tag, x, y, w: Math.round(r.width), h: Math.round(r.height) };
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
    if (items.length >= 3000) { truncated = true; break; }
    let ref = st.byEl.get(el);
    if (!ref || st.refs.get(ref) !== el) {
      ref = 'e' + (++st.seq);
      st.byEl.set(el, ref);
      st.refs.set(ref, el);
    }
    item.ref = ref;
    items.push(item);
    if (interactive || heading) covered.add(el);
  }
  const total = items.length;
  const shownItems = items.slice(offset, offset + limit);
  const more = total > offset + shownItems.length;
  return {
    url: location.href,
    title: document.title,
    viewport: {
      w: window.innerWidth, h: window.innerHeight,
      scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY),
      docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight,
    },
    bodyClass: body ? body.className : '',
    items: shownItems, total, offset, shown: shownItems.length, truncated: more || truncated,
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
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let covered = false, blocker = null;
  try {
    const top = document.elementFromPoint(cx, cy);
    if (top && top !== el && !el.contains(top) && !top.contains(el)) {
      covered = true;
      const tcs = getComputedStyle(top);
      blocker = {
        tag: top.tagName.toLowerCase(), id: top.id || '',
        classes: (top.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 2),
        text: norm(top.innerText || top.textContent || '').slice(0, 60),
        pointerEvents: tcs.pointerEvents, zIndex: tcs.zIndex,
      };
    }
  } catch {}
  return {
    tag: el.tagName.toLowerCase(), role,
    name: name.length > 120 ? name.slice(0, 119) + '…' : name,
    id: el.id || '', x: cx, y: cy,
    w: r.width, h: r.height, covered, blocker,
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

function pageExpectInfo(target, nth) {
  const el = pageResolve(target, nth || 0);
  const ctl = el.tagName === 'LABEL' ? (el.control || el.querySelector('input:not([type="hidden"]),select,textarea')) : el;
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const clone = el.cloneNode(true);
  clone.querySelectorAll('script,style,noscript,template,[aria-hidden="true"],[hidden]').forEach((n) => n.remove());
  const parts = [];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const t = norm(node.textContent || '');
      if (t) parts.push(t);
    } else if (node.nodeType === 1) {
      for (const c of node.childNodes) walk(c);
    }
  };
  walk(clone);
  let value = '';
  if (ctl && ctl.tagName === 'SELECT') value = ctl.value || '';
  else if (ctl && 'value' in ctl) value = ctl.value == null ? '' : String(ctl.value);
  const checked = !!(ctl && (ctl.checked === true || (ctl.getAttribute && ctl.getAttribute('aria-checked') === 'true')));
  const textVal = norm(parts.join(' ')) || norm(el.getAttribute('aria-label') || '');
  return {
    tag: el.tagName.toLowerCase(), id: el.id || '', text: textVal, value, checked,
    role: el.getAttribute('role') || '', disabled: !!(ctl && ctl.disabled), href: el.href || '',
  };
}

function pageAttrInfo(target, nth, attr) {
  const el = pageResolve(target, nth || 0);
  let v = el.getAttribute(attr);
  if (v === null && attr in el) {
    const p = el[attr];
    if (typeof p !== 'function') v = p === null || p === undefined ? null : String(p);
  }
  return { value: v, tag: el.tagName.toLowerCase(), id: el.id || '' };
}

function pageExists(target, nth) {
  try {
    const el = pageResolve(target, nth || 0);
    return !!(el && el.isConnected);
  } catch (e) { return false; }
}

function pageStorageOp(op, key, value, isSession) {
  const st = isSession ? sessionStorage : localStorage;
  const dump = (s) => {
    const o = {};
    for (let i = 0; i < s.length; i++) { const k = s.key(i); o[k] = s.getItem(k); }
    return o;
  };
  if (op === 'dump') return { local: dump(localStorage), session: dump(sessionStorage), cookies: document.cookie || '' };
  if (op === 'get') return { value: st.getItem(key) };
  if (op === 'set') { st.setItem(key, String(value)); return { value: st.getItem(key) }; }
  if (op === 'remove') { st.removeItem(key); return { removed: true }; }
  if (op === 'clear') { st.clear(); return { cleared: true }; }
  throw new Error('unknown storage op: ' + op);
}

async function pagePwaInfo(op) {
  if (op === 'clear-caches') {
    if (!('caches' in window)) return { cleared: 0 };
    const keys = await caches.keys();
    for (const k of keys) await caches.delete(k);
    return { cleared: keys.length };
  }
  if (op === 'unregister-sw') {
    if (!('serviceWorker' in navigator)) return { unregistered: 0 };
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) await r.unregister();
    return { unregistered: regs.length };
  }
  const info = { url: location.href, title: document.title };
  try {
    info.caches = [];
    if ('caches' in window) {
      for (const k of await caches.keys()) {
        const c = await caches.open(k);
        const reqs = await c.keys();
        info.caches.push({ name: k, entries: reqs.length, urls: reqs.slice(0, 10).map((r) => r.url) });
      }
    }
  } catch (e) { info.cachesError = e.message; }
  try { info.indexedDB = indexedDB.databases ? await indexedDB.databases() : []; } catch (e) { info.indexedDB = []; }
  try {
    info.serviceWorkers = [];
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) info.serviceWorkers.push({ scope: r.scope, active: r.active ? r.active.scriptURL : '', waiting: r.waiting ? r.waiting.scriptURL : '', installing: r.installing ? r.installing.scriptURL : '' });
    }
  } catch (e) { info.serviceWorkers = []; }
  try { info.localKeys = Object.keys(localStorage); info.sessionKeys = Object.keys(sessionStorage); } catch (e) {}
  info.onLine = navigator.onLine;
  return info;
}

function pageRestoreStorage(obj) {
  try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}
  let local = 0, session = 0;
  for (const [k, v] of Object.entries(obj.local || {})) { try { localStorage.setItem(k, String(v)); local++; } catch (e) {} }
  for (const [k, v] of Object.entries(obj.session || {})) { try { sessionStorage.setItem(k, String(v)); session++; } catch (e) {} }
  return { local, session };
}

function pageFocusOnly(target, nth) {
  const el = pageResolve(target, nth || 0);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  if (typeof el.focus === 'function') el.focus();
  const a = document.activeElement;
  return { focused: a === el, tag: el.tagName.toLowerCase(), id: el.id || '', active: a ? (a.id || a.tagName.toLowerCase()) : '' };
}

function pageOverlayOn() {
  const st = window.__aiDebug;
  if (!st || !st.refs) return 0;
  const old = document.getElementById('__aiDebugOverlay');
  if (old) old.remove();
  const root = document.createElement('div');
  root.id = '__aiDebugOverlay';
  root.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;';
  let count = 0;
  for (const [ref, el] of st.refs) {
    if (!el || !el.isConnected) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const bx = document.createElement('div');
    bx.style.cssText = 'position:absolute;left:' + (r.left + window.scrollX) + 'px;top:' + (r.top + window.scrollY) + 'px;width:' + r.width + 'px;height:' + r.height + 'px;border:2px solid #e11d48;box-sizing:border-box;';
    const lb = document.createElement('div');
    lb.textContent = ref;
    lb.style.cssText = 'position:absolute;left:-1px;top:-16px;background:#e11d48;color:#fff;font:bold 11px/14px monospace;padding:0 3px;white-space:nowrap;';
    bx.appendChild(lb);
    root.appendChild(bx);
    count++;
  }
  document.body.appendChild(root);
  return count;
}

function pageOverlayOff() {
  const r = document.getElementById('__aiDebugOverlay');
  if (r) r.remove();
  return true;
}

function pageSignature() {
  const parts = [location.href, document.title];
  const body = document.body;
  if (body) parts.push(String(body.innerText || '').slice(0, 50000));
  const ctrls = document.querySelectorAll('input,textarea,select');
  for (const c of ctrls) {
    const type = c.getAttribute('type') || '';
    parts.push(c.tagName + ':' + type + ':' + (c.checked ? '1' : '0') + ':' + String(c.value == null ? '' : c.value).slice(0, 100));
  }
  try {
    parts.push(JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
    parts.push(JSON.stringify(Object.keys(sessionStorage).sort().map((k) => [k, sessionStorage.getItem(k)])));
  } catch (e) {}
  parts.push(String(document.documentElement.scrollHeight));
  const s = parts.join('\u0001');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return {
    hash: h.toString(16), url: location.href, title: document.title,
    controls: ctrls.length, checked: document.querySelectorAll('input:checked').length,
    textLen: body ? String(body.innerText || '').length : 0,
  };
}

function pageInvariants() {
  const issues = [];
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const loc = (el) => {
    if (!el || !el.tagName) return '';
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
  const add = (severity, type, message, el) => issues.push({ severity, type, message, locator: el ? loc(el) : '' });

  // Placeholder / empty / javascript links.
  for (const a of document.querySelectorAll('a')) {
    if (!shown(a)) continue;
    const href = a.getAttribute('href');
    const h = (href || '').trim();
    if (href === null || h === '' || h === '#') add('warn', 'dead-link', 'visible link has empty or placeholder href (' + JSON.stringify(href) + ')', a);
    else if (/^javascript:/i.test(h)) add('warn', 'js-link', 'link uses javascript: URL', a);
  }
  // Images without alt attribute.
  for (const img of document.querySelectorAll('img')) {
    if (!img.hasAttribute('alt')) add('warn', 'img-no-alt', 'image is missing alt attribute', img);
  }
  // Nested interactive elements (invalid/unpredictable click targets).
  const interactiveSel = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[onclick]';
  for (const el of document.querySelectorAll(interactiveSel)) {
    if (!shown(el)) continue;
    const anc = el.parentElement && el.parentElement.closest(interactiveSel);
    if (anc) add('warn', 'nested-interactive', 'interactive element is nested inside another interactive element', el);
  }
  // Storage values that look like JSON but fail to parse.
  for (const [storeName, st] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]]) {
    try {
      for (let i = 0; i < st.length; i++) {
        const k = st.key(i);
        const v = (st.getItem(k) || '').trim();
        if ((v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))) {
          try { JSON.parse(v); } catch (e) { issues.push({ severity: 'warn', type: 'invalid-storage-json', message: storeName + '["' + k + '"] is not valid JSON: ' + e.message, locator: storeName + ' ' + k }); }
        }
      }
    } catch (e) {}
  }
  if (!norm(document.title)) add('warn', 'missing-title', 'document has no title', document.documentElement);
  if (!document.documentElement.getAttribute('lang')) add('warn', 'missing-lang', '<html> has no lang attribute', document.documentElement);
  return { url: location.href, title: document.title, issues };
}

async function pageAxeRun(opts) {
  if (!window.axe) throw new Error('axe-core is not loaded');
  const context = opts.context || document;
  const runOpts = { resultTypes: ['violations', 'incomplete'] };
  if (opts.tags && opts.tags.length) runOpts.runOnly = { type: 'tag', values: opts.tags };
  const res = await window.axe.run(context, runOpts);
  return {
    url: location.href, title: document.title,
    violations: (res.violations || []).map((v) => ({
      id: v.id, impact: v.impact || 'minor', help: v.help, description: v.description, helpUrl: v.helpUrl,
      nodes: v.nodes.length,
      targets: (v.nodes || []).slice(0, 8).map((n) => ({
        target: (n.target || []).join(' '), html: String(n.html || '').slice(0, 200),
        failureSummary: String(n.failureSummary || '').slice(0, 300),
      })),
    })),
    incomplete: (res.incomplete || []).length,
    passes: (res.passes || []).length,
    testEngine: res.testEngine,
  };
}

function pageInspect(target, nth) {
  const el = pageResolve(target, nth || 0);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const esc = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
  const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
  let loc = '';
  if (el.id && unique('#' + esc(el.id))) loc = '#' + esc(el.id);
  if (!loc) {
    for (const attr of ['data-testid', 'data-test', 'data-qa', 'name', 'aria-label', 'title', 'placeholder']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const sel = '[' + attr + '="' + String(v).replace(/"/g, '\\"') + '"]';
      if (unique(sel)) { loc = sel; break; }
    }
  }
  if (!loc) {
    const tag = el.tagName.toLowerCase();
    const classes = (el.getAttribute('class') || '').split(/\s+/).filter((c) => c && !/\d{3,}/.test(c)).slice(0, 2);
    if (classes.length) { const sel = tag + '.' + classes.map(esc).join('.'); if (unique(sel)) loc = sel; }
  }
  if (!loc) {
    const path = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== document.body) {
      const tag = n.tagName.toLowerCase();
      let i = 1, sib = n;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === n.tagName) i++;
      const parent = n.parentElement;
      const sameCount = parent ? Array.from(parent.children).filter((c) => c.tagName === n.tagName).length : 1;
      path.unshift(sameCount > 1 ? tag + ':nth-of-type(' + i + ')' : tag);
      n = parent;
      if (n === document.body) { path.unshift('body'); break; }
    }
    loc = path.join(' > ') || el.tagName.toLowerCase();
  }
  let matches = 0;
  try { matches = document.querySelectorAll(loc).length; } catch (e) {}
  const cx = Math.max(0, Math.min(window.innerWidth - 1, r.left + r.width / 2));
  const cy = Math.max(0, Math.min(window.innerHeight - 1, r.top + r.height / 2));
  const topEl = document.elementFromPoint(cx, cy);
  const covered = !!(topEl && topEl !== el && !el.contains(topEl) && !topEl.contains(el));
  const blockers = [];
  if (covered) {
    const stack = document.elementsFromPoint(cx, cy) || [];
    for (const n of stack) {
      if (n === el || el.contains(n) || n.contains(el)) continue;
      const ncs = getComputedStyle(n);
      blockers.push({
        tag: n.tagName.toLowerCase(), id: n.id || '',
        classes: (n.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 2),
        text: norm(n.innerText || n.textContent || '').slice(0, 60),
        pointerEvents: ncs.pointerEvents, zIndex: ncs.zIndex, position: ncs.position,
      });
      if (blockers.length >= 3) break;
    }
  }
  const hiddenAncestor = el.closest('[hidden],[aria-hidden="true"]');
  const aria = {};
  for (const a of ['aria-label', 'aria-hidden', 'aria-disabled', 'aria-expanded', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-describedby', 'aria-labelledby']) {
    if (el.hasAttribute(a)) aria[a] = el.getAttribute(a);
  }
  const styleKeys = ['display', 'visibility', 'opacity', 'pointerEvents', 'cursor', 'position', 'zIndex', 'overflowX', 'overflowY', 'color', 'backgroundColor', 'fontSize', 'fontWeight', 'transform', 'outline', 'boxShadow'];
  const styles = {};
  for (const k of styleKeys) styles[k] = cs[k];
  let name = el.getAttribute('aria-label') || '';
  if (!name && el.labels && el.labels.length) name = Array.from(el.labels).map((l) => l.innerText || '').join(' ');
  if (!name) name = el.innerText || el.value || el.alt || el.title || '';
  return {
    tag: el.tagName.toLowerCase(), id: el.id || '',
    classes: (el.getAttribute('class') || '').split(/\s+/).filter(Boolean),
    role: el.getAttribute('role') || '', name: norm(name).slice(0, 160),
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), docX: Math.round(r.left + scrollX), docY: Math.round(r.top + scrollY) },
    inViewport: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
    hidden: !r.width || !r.height || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0,
    hiddenAncestor: hiddenAncestor ? (hiddenAncestor.id || hiddenAncestor.tagName.toLowerCase()) : '',
    disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true', readOnly: !!el.readOnly,
    tabIndex: el.tabIndex, inert: !!el.closest('[inert]'), aria, styles,
    locator: { selector: loc, matches }, covered, blockers,
    topElement: topEl ? { tag: topEl.tagName.toLowerCase(), id: topEl.id || '', text: norm(topEl.innerText || '').slice(0, 60) } : null,
  };
}

function pageFocusedInfo() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) {
    return { tag: 'body', id: '', role: '', type: '', name: '', visible: true, outline: '', boxShadow: '', rect: { x: 0, y: 0, w: 0, h: 0 } };
  }
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  let name = el.getAttribute('aria-label') || '';
  if (!name && el.labels && el.labels.length) name = Array.from(el.labels).map((l) => l.innerText || '').join(' ');
  if (!name) name = el.innerText || el.value || el.getAttribute('placeholder') || el.title || '';
  return {
    tag: el.tagName.toLowerCase(), id: el.id || '', role: el.getAttribute('role') || '', type: el.getAttribute('type') || '',
    name: String(name).replace(/\s+/g, ' ').trim().slice(0, 100),
    visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[aria-hidden="true"]'),
    outline: cs.outlineStyle === 'none' ? 'none' : (cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor),
    boxShadow: cs.boxShadow,
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
  };
}

function pageMaskOn(selectors) {
  const old = document.getElementById('__aiDebugMask');
  if (old) old.remove();
  const root = document.createElement('div');
  root.id = '__aiDebugMask';
  root.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483646;';
  let count = 0;
  for (const sel of selectors) {
    let els = [];
    try { els = Array.from(document.querySelectorAll(sel)); } catch (e) { continue; }
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const m = document.createElement('div');
      m.style.cssText = 'position:absolute;left:' + (r.left + window.scrollX) + 'px;top:' + (r.top + window.scrollY) + 'px;width:' + r.width + 'px;height:' + r.height + 'px;background:#808080;';
      root.appendChild(m);
      count++;
    }
  }
  document.body.appendChild(root);
  return count;
}

function pageMaskOff() {
  const r = document.getElementById('__aiDebugMask');
  if (r) r.remove();
  return true;
}

async function pageScrollThrough(opts) {
  const frac = Number(opts && opts.step) || 0.8;
  const delay = Number(opts && opts.delay) || 30;
  const stepPx = Math.max(100, Math.floor(window.innerHeight * frac));
  const start = window.scrollY;
  const h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
  let steps = 0;
  for (let y = 0; y <= h; y += stepPx) {
    window.scrollTo(0, y);
    steps++;
    await new Promise((r) => setTimeout(r, delay));
    if (steps > 120) break;
  }
  window.scrollTo(0, start);
  await new Promise((r) => setTimeout(r, Math.min(200, delay * 3)));
  return { scrollHeight: h, steps, returnedTo: window.scrollY };
}

function pageSecurityChecks() {
  const issues = [];
  const isHttps = location.protocol === 'https:';
  const add = (severity, type, message, locator) => issues.push({ severity, type, message, locator: locator || '' });
  const resources = performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /^https?:/i.test(n));
  for (const sel of ['img[src]', 'script[src]', 'link[href]', 'iframe[src]', 'audio[src]', 'video[src]', 'source[src]']) {
    for (const el of document.querySelectorAll(sel)) {
      const v = el.getAttribute('src') || el.getAttribute('href') || '';
      if (/^http:\/\//i.test(v)) resources.push(v);
    }
  }
  if (isHttps) {
    for (const u of Array.from(new Set(resources))) if (/^http:\/\//i.test(u)) add('error', 'mixed-content', 'HTTP resource loaded on HTTPS page: ' + u, u);
  }
  for (const a of document.querySelectorAll('a[target="_blank"]')) {
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    if (!rel.includes('noopener') && !rel.includes('noreferrer')) add('warn', 'blank-noopener', 'target="_blank" link without rel=noopener/noreferrer: ' + (a.getAttribute('href') || ''), a.id || '');
  }
  if (isHttps) {
    for (const f of document.querySelectorAll('form')) {
      const act = f.getAttribute('action') || '';
      if (/^http:\/\//i.test(act)) add('error', 'insecure-form', 'form submits over HTTP on HTTPS page: ' + act, f.id || '');
    }
  }
  let cspMeta = false;
  for (const m of document.querySelectorAll('meta[http-equiv]')) {
    if ((m.getAttribute('http-equiv') || '').toLowerCase() === 'content-security-policy') cspMeta = true;
  }
  if (!cspMeta) add('warn', 'missing-csp-meta', 'no CSP meta tag in document (check HTTP header separately)', '');
  return { url: location.href, isHttps, issues };
}

function pagePerfData() {
  const nav = performance.getEntriesByType('navigation')[0] || null;
  const paints = performance.getEntriesByType('paint') || [];
  const perf = window.__aiDebugPerf || {};
  const resources = performance.getEntriesByType('resource').map((r) => ({
    name: r.name, type: r.initiatorType || 'other',
    start: Math.round(r.startTime), duration: Math.round(r.duration),
    transfer: r.transferSize || 0, decoded: r.decodedBodySize || 0, encoded: r.encodedBodySize || 0,
  }));
  const byType = {};
  for (const r of resources) {
    const k = r.type || 'other';
    if (!byType[k]) byType[k] = { count: 0, transfer: 0, decoded: 0, duration: 0 };
    byType[k].count++; byType[k].transfer += r.transfer; byType[k].decoded += r.decoded; byType[k].duration += r.duration;
  }
  const longtasks = Array.isArray(perf.longtasks) ? perf.longtasks.slice(-100) : [];
  const durs = longtasks.map((x) => x.dur);
  return {
    url: location.href, title: document.title,
    nav: nav ? {
      ttfb: Math.round(nav.responseStart || 0),
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      duration: Math.round(nav.duration || 0),
      transfer: nav.transferSize || 0, decoded: nav.decodedBodySize || 0,
    } : null,
    paints: Object.fromEntries(paints.map((p) => [p.name, Math.round(p.startTime)])),
    lcp: Math.round(perf.lcp || 0),
    cls: Math.round((perf.cls || 0) * 10000) / 10000,
    longtasks: {
      count: longtasks.length,
      total: Math.round(durs.reduce((a, b) => a + b, 0)),
      max: durs.length ? Math.round(Math.max(...durs)) : 0,
      items: longtasks.slice(-20).map((x) => ({ start: Math.round(x.start), dur: Math.round(x.dur) })),
    },
    resources, resourceSummary: byType,
    dom: {
      nodes: document.getElementsByTagName('*').length, documents: 1,
      stylesheets: document.styleSheets.length, scripts: document.scripts.length,
      images: document.images.length,
    },
    visibility: document.visibilityState,
  };
}

async function pageFps(ms) {
  const dur = Math.max(100, Math.min(60000, Number(ms) || 1000));
  return await new Promise((resolve) => {
    let frames = 0, last = 0, start = 0, maxGap = 0, janky = 0;
    const gaps = [];
    const loop = (now) => {
      if (!start) { start = now; last = now; }
      frames++;
      if (frames > 1) {
        const gap = now - last;
        gaps.push(gap);
        if (gap > maxGap) maxGap = gap;
        if (gap > (1000 / 60) * 1.5) janky++;
      }
      last = now;
      if (now - start >= dur) {
        const elapsed = now - start;
        const sorted = gaps.slice().sort((a, b) => a - b);
        const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
        resolve({
          duration: Math.round(elapsed), frames,
          fps: elapsed > 0 ? Math.round(frames * 1000 / elapsed * 10) / 10 : 0,
          avgFrameMs: Math.round(avgGap * 100) / 100,
          p95FrameMs: sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] * 100) / 100 : 0,
          maxFrameMs: Math.round(maxGap * 100) / 100,
          jankyFrames: janky, visibility: document.visibilityState,
        });
      } else {
        requestAnimationFrame(loop);
      }
    };
    requestAnimationFrame(loop);
  });
}

async function pageAudit(opts) {
  const issues = [];
  const minTap = Number(opts.minTap) || 44;
  const vw = window.innerWidth;
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const loc = (el) => {
    if (!el || !el.tagName) return '';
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

  // Broken images, including lazy/offscreen ones (probe with Image()).
  const imgs = Array.from(document.querySelectorAll('img'));
  const imageTasks = [];
  for (let idx = 0; idx < imgs.length; idx++) {
    const img = imgs[idx];
    if (img.closest('[hidden]')) continue;
    const cs = getComputedStyle(img);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const src = img.currentSrc || img.src || img.getAttribute('src') || '';
    if (!src) { add('warn', 'image-no-src', 'image has no src', img); continue; }
    if (img.complete) {
      if (img.naturalWidth === 0) add('error', 'broken-image', 'image failed to load: ' + src, img);
    } else if (idx < 120) {
      imageTasks.push((async () => {
        const ok = await new Promise((resolve) => {
          const probe = new Image();
          let done = false;
          const finish = (val) => { if (!done) { done = true; resolve(val); } };
          probe.onload = () => finish(true);
          probe.onerror = () => finish(false);
          probe.src = src;
          setTimeout(() => finish(null), 3000);
        });
        if (ok === false) add('error', 'broken-image', 'lazy image failed to load: ' + src, img);
      })());
    }
  }
  if (imageTasks.length) await Promise.all(imageTasks);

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

  // Keyboard: visible interactive elements that cannot receive focus.
  for (const el of document.body.querySelectorAll('a[href],button,input,select,textarea,summary,[role="button"],[onclick]')) {
    if (!shown(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
    if (el.disabled) continue;
    if (el.tabIndex < 0) add('warn', 'not-focusable', 'interactive element is not in keyboard tab order (tabindex=' + el.tabIndex + ')', el);
  }

  // Text contrast (WCAG 2.x approximate; skips gradients/transparent layers).
  const parseColor = (str) => {
    const m = String(str || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[,\s/]+/).map(Number);
    if (p.length < 3) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v - 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const bgOf = (el) => {
    let n = el;
    while (n && n.nodeType === 1) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0.05) return c.a >= 0.95 ? c : null;
      n = n.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  let contrastChecked = 0;
  const textEls = document.querySelectorAll('p,span,a,button,label,li,td,th,h1,h2,h3,h4,h5,h6,div,small,strong,em,b,i,figcaption,dt,dd,legend,summary');
  for (const el of textEls) {
    if (issues.length > 220) break;
    if (!shown(el) || el.disabled) continue;
    let hasText = false;
    for (const n of el.childNodes) if (n.nodeType === 3 && norm(n.textContent)) { hasText = true; break; }
    if (!hasText) continue;
    const cs = getComputedStyle(el);
    if (cs.webkitTextFillColor === 'rgba(0, 0, 0, 0)') continue;
    const fg = parseColor(cs.color);
    const bg = bgOf(el);
    if (!fg || !bg || fg.a < 0.9) continue;
    const fs = parseFloat(cs.fontSize) || 16;
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
    const large = fs >= 24 || (bold && fs >= 18.66);
    const need = large ? 3 : 4.5;
    const l1 = lum(fg), l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    contrastChecked++;
    if (ratio + 0.05 < need) {
      add('warn', 'low-contrast', 'contrast ' + ratio.toFixed(2) + ':1 < ' + need + ':1 (font ' + Math.round(fs) + 'px)', el);
    }
  }

  // Same-origin link health (404 / network failures).
  let linksChecked = 0;
  if (opts.checkLinks) {
    const seen = new Set();
    const hrefs = [];
    for (const a of document.querySelectorAll('a[href]')) {
      if (hrefs.length >= 60) break;
      const href = a.href;
      if (!href || !/^https?:/i.test(href)) continue;
      let u;
      try { u = new URL(href); } catch { continue; }
      if (u.origin !== location.origin) continue;
      u.hash = '';
      if (u.href === location.href.split('#')[0]) continue;
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      hrefs.push({ href: u.href, el: a });
    }
    linksChecked = hrefs.length;
    await Promise.all(hrefs.map(async (h) => {
      let status = 0, err = '';
      try {
        let r = await fetch(h.href, { method: 'HEAD', cache: 'no-store' });
        if (r.status === 405 || r.status === 501) r = await fetch(h.href, { method: 'GET', cache: 'no-store' });
        status = r.status;
      } catch (e) { err = (e && e.message) || 'network error'; }
      if (err) add('warn', 'broken-link', 'link check failed (' + err + '): ' + h.href, h.el);
      else if (status >= 400) add('warn', 'broken-link', 'link returns HTTP ' + status + ': ' + h.href, h.el);
    }));
  }

  return {
    url: location.href, title: document.title,
    issues,
    stats: {
      viewport: vw + 'x' + window.innerHeight, doc: document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight,
      interactive: document.body.querySelectorAll(interactiveSel).length,
      images: imgs.length,
      links: document.querySelectorAll('a[href]').length,
      linksChecked,
      contrastChecked,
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
  if (snap.truncated) lines.push('… more items (use --offset/--limit, --within eN or --max-text)');
  const off = snap.items.filter((i) => i.off).length;
  const total = snap.total !== undefined ? snap.total : snap.items.length;
  const offset = snap.offset || 0;
  if (total > snap.items.length || offset > 0) {
    lines.push('showing ' + (total ? offset + 1 : 0) + '-' + (offset + snap.items.length) + ' of ' + total + ' items' + (off ? ' (' + off + ' offscreen)' : ''));
  } else {
    lines.push(snap.items.length + ' items' + (off ? ' (' + off + ' offscreen)' : ''));
  }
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
    scheme: cfg.scheme || '',
    offline: false,
    blocked: [],
    lastMark: 0,
    lastNetActivity: Date.now(),
    throttle: null,
    recorder: null,
    runningScenario: false,
    adbNodes: new Map(),
    profiler: null,
    tracer: null,
    coverage: null,
    styleSheets: new Map(),
    changeMark: null,
    mediaFeatures: {},
    vision: 'none',
    zoomBase: null,
    mocks: [],
    wsFrames: [],
    mainHeaders: null,
    screencast: null,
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
      state.lastNetActivity = Date.now();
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
      if (p.type === 'Document' && resp.headers) state.mainHeaders = resp.headers;
      if (req) { req.status = resp.status; req.type = p.type || req.type; req.mime = resp.mimeType; }
      if (resp.status >= 400 && resp.url && !/^(data:|blob:)/.test(resp.url)) {
        const entry = { kind: 'http', level: 'error', text: 'HTTP ' + resp.status + ' ' + resp.url, url: resp.url, status: resp.status, t: Date.now() };
        pushCap(state.logs, entry);
        pushCap(state.issues, { kind: 'http', level: 'error', text: entry.text, url: resp.url, t: entry.t });
      }
    } else if (method === 'Network.loadingFailed') {
      const id = p.requestId;
      state.lastNetActivity = Date.now();
      const req = state.requests.get(id);
      state.requests.delete(id);
      const url = req ? req.url : '';
      const error = p.errorText || 'loading failed';
      const aborted = p.canceled || /ERR_ABORTED/.test(error);
      const entry = { kind: 'network', level: aborted ? 'warn' : 'error', text: error + (url ? ' ' + url : ''), url, error, t: Date.now() };
      pushCap(state.logs, entry);
      if (!aborted) pushCap(state.issues, { kind: 'network', level: 'error', text: entry.text, url, t: entry.t });
      pushCap(state.requestLog, { id, url, method: req ? req.method : '', type: p.type || (req && req.type) || '', status: 0, failed: !aborted, aborted, error });
    } else if (method === 'Network.loadingFinished') {
      const id = p.requestId;
      state.lastNetActivity = Date.now();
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
    } else if (method === 'Network.webSocketFrameSent' || method === 'Network.webSocketFrameReceived') {
      if (state.wsFrames.length >= 300) state.wsFrames.shift();
      state.wsFrames.push({
        direction: method.endsWith('Sent') ? 'sent' : 'received',
        opcode: p.response && p.response.opcode,
        data: trunc(String((p.response && p.response.payloadData) || ''), 2000),
        t: Date.now(),
      });
    } else if (method === 'Fetch.requestPaused') {
      const pUrl = (p.request && p.request.url) || '';
      const mock = (state.mocks || []).find((m) => { try { return m.re ? m.re.test(pUrl) : pUrl.includes(m.pattern); } catch { return false; } });
      (async () => {
        try {
          if (!mock) { await state.cdp.send('Fetch.continueRequest', { requestId: p.requestId }); return; }
          if (mock.delayMs) await sleep(mock.delayMs);
          if (mock.fail) { await state.cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: mock.errorReason || 'Failed' }); return; }
          const headers = [{ name: 'Content-Type', value: mock.contentType || 'application/json' }];
          await state.cdp.send('Fetch.fulfillRequest', {
            requestId: p.requestId, responseCode: mock.status || 200, responseHeaders: headers,
            body: Buffer.from(mock.body || '').toString('base64'),
          });
        } catch (e) {
          try { await state.cdp.send('Fetch.continueRequest', { requestId: p.requestId }); } catch {}
        }
      })();
    } else if (method === 'Page.screencastFrame') {
      if (state.screencast) {
        const t = p.metadata && p.metadata.timestamp ? p.metadata.timestamp * 1000 : Date.now();
        if (!state.screencast.lastT || t - state.screencast.lastT >= state.screencast.interval * 0.8) {
          state.screencast.frames.push(p.data);
          state.screencast.lastT = t;
          if (state.screencast.frames.length > 400) state.screencast.frames.shift();
        }
      }
      state.cdp && state.cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    } else if (method === 'CSS.styleSheetAdded') {
      const h = p.header || {};
      if (h.styleSheetId) state.styleSheets.set(h.styleSheetId, { sourceURL: h.sourceURL || h.origin || '', length: h.length || 0, isInline: !!h.isInline, origin: h.origin || '' });
    } else if (method === 'Tracing.dataCollected') {
      if (state.tracer) {
        for (const e of (p.value || [])) state.tracer.events.push(e);
      }
    } else if (method === 'Tracing.tracingComplete') {
      if (state.tracer && state.tracer.resolveDone) {
        const r = state.tracer.resolveDone;
        state.tracer.resolveDone = null;
        r();
      }
    } else if (method === 'Inspector.targetCrashed') {
      pushCap(state.logs, { kind: 'crash', level: 'error', text: 'page target crashed', url: '', t: Date.now() });
      pushCap(state.issues, { kind: 'crash', level: 'error', text: 'page target crashed', url: '', t: Date.now() });
    }
  }

  async function applyMediaFeatures() {
    const features = Object.entries(state.mediaFeatures || {})
      .filter(([, v]) => v !== '' && v !== undefined && v !== null)
      .map(([name, value]) => ({ name, value: String(value) }));
    await state.cdp.send('Emulation.setEmulatedMedia', { features });
  }

  async function applyScheme(scheme) {
    const value = scheme === 'dark' || scheme === 'light' ? scheme : '';
    state.scheme = value;
    if (value) state.mediaFeatures['prefers-color-scheme'] = value;
    else delete state.mediaFeatures['prefers-color-scheme'];
    await applyMediaFeatures();
  }

  async function applyNetwork() {
    if (!state.cdp || !state.connected) return;
    if (state.offline || state.throttle) {
      const presets = {
        slow: { latency: 500, downloadThroughput: 8 * 1024, uploadThroughput: 4 * 1024, connectionType: 'cellular2g' },
        '3g': { latency: 200, downloadThroughput: 100 * 1024, uploadThroughput: 50 * 1024, connectionType: 'cellular3g' },
        '4g': { latency: 60, downloadThroughput: 1024 * 1024, uploadThroughput: 512 * 1024, connectionType: 'cellular4g' },
      };
      const p = state.throttle ? presets[state.throttle] : { latency: 0, downloadThroughput: -1, uploadThroughput: -1, connectionType: 'none' };
      await state.cdp.send('Network.emulateNetworkConditions', {
        offline: !!state.offline, latency: p.latency,
        downloadThroughput: p.downloadThroughput, uploadThroughput: p.uploadThroughput,
        connectionType: p.connectionType,
      });
    } else {
      await state.cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1, connectionType: 'wifi',
      });
    }
    await state.cdp.send('Network.setBlockedURLs', { urls: state.blocked || [] });
  }

  async function connectCdp(preferId = '') {
    const target = await waitForTarget(state.cdpBase, 15000, preferId || (state.target && state.target.id) || '');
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
    try { await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); } catch {}
    if (cfg.mode === 'browser') {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: cfg.width, height: cfg.height, deviceScaleFactor: cfg.scale, mobile: !!cfg.mobile,
      });
      if (cfg.mobile || cfg.touch) {
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      }
    }
    if (state.scheme) await applyScheme(state.scheme);
    else if (Object.keys(state.mediaFeatures || {}).length) await applyMediaFeatures();
    if (state.vision && state.vision !== 'none') { try { await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: state.vision }); } catch {} }
    await applyNetwork();
    const perfInit = `try {
      if (!window.__aiDebugPerf) {
        var p = window.__aiDebugPerf = { lcp: 0, cls: 0, longtasks: [] };
        try { new PerformanceObserver(function (list) { for (var i = 0; i < list.getEntries().length; i++) { var e = list.getEntries()[i]; if (e.startTime > p.lcp) p.lcp = e.startTime; } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
        try { new PerformanceObserver(function (list) { for (var i = 0; i < list.getEntries().length; i++) { var e = list.getEntries()[i]; if (!e.hadRecentInput) p.cls += e.value; } }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
        try { new PerformanceObserver(function (list) { for (var i = 0; i < list.getEntries().length; i++) { var e = list.getEntries()[i]; p.longtasks.push({ start: e.startTime, dur: e.duration }); if (p.longtasks.length > 500) p.longtasks.shift(); } }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
      }
    } catch (e) {}`;
    const srcParts = [perfInit];
    if (cfg.standalone || cfg.app) {
      srcParts.push("try{Object.defineProperty(navigator,'standalone',{get:function(){return true;},configurable:true});}catch(e){}");
    }
    if (cfg.tauri) {
      srcParts.push("try{window.__TAURI_INTERNALS__=window.__TAURI_INTERNALS__||{};}catch(e){}");
    }
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: srcParts.join('\n') });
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
      offset: Number(opts.offset) || 0,
      maxText: Number(opts.maxText) || (opts.full ? 500 : 140),
      filter: opts.filter || '',
      role: opts.role || '',
      inView: !!opts.inView,
      within: opts.within || '',
      nth: Number(opts.nth) || 0,
    };
    return callPage(pageSnapshot, so);
  }

  async function waitNetworkIdle(timeoutMs = 5000, idleMs = 300) {
    const deadline = Date.now() + timeoutMs;
    let idleStart = 0;
    while (Date.now() < deadline) {
      let ready = false;
      try { ready = (await evaluate('document.readyState', { timeout: 500 })) === 'complete'; } catch {}
      const quiet = state.requests.size === 0 && (Date.now() - state.lastNetActivity) >= idleMs;
      if (ready && quiet) {
        if (!idleStart) idleStart = Date.now();
        if (Date.now() - idleStart >= idleMs) return true;
      } else {
        idleStart = 0;
      }
      await sleep(100);
    }
    return false;
  }

  function runtimeIssueSummary() {
    return { total: state.issues.length, errors: state.issues.filter((i) => i.level === 'error').length, warnings: state.issues.filter((i) => i.level === 'warn').length };
  }

  async function doClick(target, opts = {}) {
    let info = await callPage(pageTargetInfo, target, Number(opts.nth) || 0);
    // Wait for transient loading overlays (splash screens, fade-outs) before clicking.
    let tries = 0;
    while (info && info.covered && tries < 15) {
      await sleep(100);
      tries++;
      info = await callPage(pageTargetInfo, target, Number(opts.nth) || 0);
    }
    if (info && info.covered) {
      const b = info.blocker || {};
      throw new Error('target is covered by <' + (b.tag || 'overlay') + '>' + (b.id ? '#' + b.id : '') + (b.text ? ' "' + b.text + '"' : '') + ' at click point — click would hit the overlay');
    }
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
    let res;
    if (opts.annotate) {
      await callPage(pageOverlayOn);
      await sleep(40);
    }
    try {
      res = await state.cdp.send('Page.captureScreenshot', params, 30000);
    } finally {
      if (opts.annotate) { try { await callPage(pageOverlayOff); } catch {} }
    }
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
      const key = (i.severity || 'info') + '|' + (i.theme || '') + '|' + (i.type || '') + '|' + (i.message || '');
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
      lines.push(`${lvl}${i.theme ? ' [' + i.theme + ']' : ''} [${i.type}] ${i.message}${where}`);
    }
    if (report.reportPath) lines.push('Report: ' + report.reportPath);
    if (report.markdownPath) lines.push('Markdown: ' + report.markdownPath);
    return lines.join('\n');
  }

  const RECORD_SKIP = new Set([
    'status', 'snapshot', 'find', 'screenshot', 'logs', 'errors', 'network', 'eval',
    'audit', 'explore', 'stop', 'record', 'mark', 'wait-idle', 'targets', 'use', 'run',
    'storage', 'logcat', 'perf', 'profile', 'trace', 'coverage', 'waterfall', 'memory',
    'fps', 'smooth', 'device-perf', 'expect-perf', 'expect-budget',
    'bugtest', 'props', 'a11y', 'visual',
  ]);

  function snapshotOptions(flags, extra = {}) {
    return {
      limit: flags.limit, offset: flags.offset, maxText: flags['max-text'], full: flags.full,
      filter: flags.filter || '', role: flags.role || '', inView: !!flags['in-view'],
      within: flags.within || '', nth: flags.nth, ...extra,
    };
  }

  function relativeToCurrent(url, base) {
    try {
      const u = new URL(url, base);
      const b = new URL(base);
      if (u.origin === b.origin) return u.pathname + u.search + u.hash;
      return u.href;
    } catch { return url; }
  }

  function currentBase() {
    return state.currentUrl || state.serverUrl || '';
  }

  function parseExpected(args, flags, defaultMode) {
    const target = args[0];
    let expected;
    let mode = defaultMode;
    if (args.length >= 2) expected = args[1];
    if (expected === undefined) {
      if (typeof flags.equals === 'string') { expected = flags.equals; mode = 'equals'; }
      else if (typeof flags.exact === 'string') { expected = flags.exact; mode = 'equals'; }
      else if (typeof flags.contains === 'string') { expected = flags.contains; mode = 'contains'; }
      else if (typeof flags.regex === 'string') { expected = flags.regex; mode = 'regex'; }
    } else {
      if (flags.exact === true || typeof flags.equals === 'string') mode = 'equals';
      else if (flags.regex === true || typeof flags.regex === 'string') mode = 'regex';
      else if (flags.contains === true || typeof flags.contains === 'string') mode = 'contains';
    }
    if (target === undefined || expected === undefined) {
      throw new Error('expected value missing (pass target and expected text, or --equals/--contains/--regex)');
    }
    return { target, expected: String(expected), mode };
  }

  function matchExpected(actual, spec) {
    if (spec.mode === 'equals') return actual === spec.expected;
    if (spec.mode === 'regex') {
      let re;
      try { re = new RegExp(spec.expected); } catch (e) { throw new Error('bad regex: ' + e.message); }
      return re.test(actual);
    }
    return actual.includes(spec.expected);
  }

  function cleanArgsForRecord(cmd, args) {
    const a = args.map((x) => String(x));
    if (cmd === 'goto' && a[0]) a[0] = relativeToCurrent(a[0], currentBase());
    return a;
  }

  const RECORD_FLAGS = ['exact', 'regex', 'contains', 'equals', 'nth', 'timeout', 'wait', 'touch', 'append', 'full', 'role', 'within', 'offset', 'limit'];
  function recordStep(cmd, args, flags) {
    if (!state.recorder || state.runningScenario || RECORD_SKIP.has(cmd)) return;
    const f = {};
    for (const k of RECORD_FLAGS) if (flags[k] !== undefined) f[k] = flags[k];
    const step = { cmd, args: cleanArgsForRecord(cmd, args || []) };
    if (Object.keys(f).length) step.flags = f;
    state.recorder.steps.push(step);
  }

  function tokenizeStep(s) {
    const out = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
    return out;
  }

  function normalizeStep(step) {
    if (typeof step === 'string') {
      const parsed = parseArgv(tokenizeStep(step));
      const cmd = parsed.args.shift();
      if (!cmd) throw new Error('empty scenario step');
      return { cmd, args: parsed.args, flags: parsed.flags };
    }
    if (Array.isArray(step)) {
      if (!step.length) throw new Error('empty scenario step');
      return { cmd: String(step[0]), args: step.slice(1).map((x) => typeof x === 'string' ? x : JSON.stringify(x)) };
    }
    if (step && typeof step === 'object') {
      if (!step.cmd) throw new Error('scenario step object missing "cmd"');
      return { cmd: String(step.cmd), args: (step.args || []).map((x) => typeof x === 'string' ? x : JSON.stringify(x)), flags: step.flags || {} };
    }
    throw new Error('bad scenario step: ' + JSON.stringify(step));
  }

  function summarizeText(t) {
    if (!t) return '';
    const line = String(t).split(/\r?\n/)[0];
    return trunc(line, 300);
  }

  async function runScenario(name, scenarioDoc, flags, scenarioPath = '') {
    const steps = Array.isArray(scenarioDoc) ? scenarioDoc : (scenarioDoc.steps || []);
    if (!Array.isArray(steps)) throw new Error('scenario "steps" must be an array');
    const scName = name || scenarioDoc.name || 'scenario';
    const prevRecorder = state.recorder;
    state.recorder = null;
    state.runningScenario = true;
    const started = Date.now();
    state.logs = []; state.issues = []; state.requestLog = []; state.requests.clear(); state.lastMark = 0; state.lastNetActivity = Date.now();
    const results = [];
    let passed = true;
    let initialUrl = '';
    try {
      if (!Array.isArray(scenarioDoc) && scenarioDoc.url) {
        const page = await getPageState();
        const base = page.url && page.url !== 'about:blank' ? page.url : (state.serverUrl || 'http://127.0.0.1/');
        const url = new URL(scenarioDoc.url, base).href;
        await navigateAndWait(url, 180);
        initialUrl = url;
      }
      for (let i = 0; i < steps.length; i++) {
        const st = normalizeStep(steps[i]);
        if (st.cmd === 'run') throw new Error('nested "run" is not allowed');
        const t0 = Date.now();
        const entry = { index: i + 1, cmd: st.cmd, args: st.args, flags: st.flags, ok: true, message: '' };
        try {
          const res = await handleCommand(st.cmd, st.args, st.flags);
          if (res && res.screenshot) {
            const file = path.join(SHOTS_DIR, 'run-' + scName.replace(/[^\w.-]+/g, '_') + '-' + String(i + 1).padStart(2, '0') + '.png');
            ensureDir(SHOTS_DIR);
            fs.writeFileSync(file, Buffer.from(res.screenshot.base64, 'base64'));
            entry.message = 'screenshot saved: ' + path.relative(REPO, file);
            entry.screenshot = path.relative(REPO, file);
          } else {
            entry.message = summarizeText(res && res.text);
            if (res && res.data && res.data.passed === false) throw new Error(entry.message || 'step reported failure');
          }
        } catch (e) {
          entry.ok = false;
          entry.message = trunc(e && e.message ? e.message : String(e), 500);
          passed = false;
          if (!flags['no-shot']) {
            try {
              if (state.connected) {
                const s = await takeScreenshotData({});
                ensureDir(SHOTS_DIR);
                const file = path.join(SHOTS_DIR, 'run-' + scName.replace(/[^\w.-]+/g, '_') + '-fail-' + String(i + 1).padStart(2, '0') + '.png');
                fs.writeFileSync(file, Buffer.from(s.base64, 'base64'));
                entry.screenshot = path.relative(REPO, file);
              }
            } catch {}
          }
        }
        entry.ms = Date.now() - t0;
        results.push(entry);
        if (!entry.ok && !flags['keep-going']) break;
      }
    } finally {
      state.runningScenario = false;
      state.recorder = prevRecorder;
    }
    const okCount = results.filter((r) => r.ok).length;
    const totalMs = Date.now() - started;
    ensureDir(REPORTS_DIR);
    const baseName = 'run-' + scName.replace(/[^\w.-]+/g, '_') + '-' + stamp();
    const reportPath = path.join(REPORTS_DIR, baseName + '.json');
    const mdPath = path.join(REPORTS_DIR, baseName + '.md');
    let junitPath = '';
    const report = {
      name: scName, scenario: scenarioPath || undefined, passed, initialUrl: initialUrl || undefined,
      steps: results, ok: okCount, total: results.length, ms: totalMs,
      runtimeIssues: state.issues.slice(), reportPath: path.relative(REPO, reportPath), markdownPath: path.relative(REPO, mdPath),
    };
    if (flags.junit) {
      junitPath = path.join(REPORTS_DIR, baseName + '.xml');
      report.junitPath = path.relative(REPO, junitPath);
      const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const cases = results.map((r) => {
        const nm = esc(r.cmd + (r.args.length ? ' ' + r.args.join(' ') : ''));
        const fail = r.ok ? '' : `<failure message="${esc(r.message)}">${esc(r.message)}</failure>`;
        return `    <testcase classname="${esc(scName)}" name="${nm}" time="${(r.ms / 1000).toFixed(3)}">${fail}</testcase>`;
      }).join('\n');
      fs.writeFileSync(junitPath, `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${esc(scName)}" tests="${results.length}" failures="${results.length - okCount}" time="${(totalMs / 1000).toFixed(3)}">\n${cases}\n</testsuite>\n`);
    }
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    const lines = ['Run: ' + scName + (passed ? ' — PASS' : ' — FAIL')];
    for (const r of results) {
      const cmdLine = r.cmd + (r.args.length ? ' ' + r.args.join(' ') : '');
      lines.push((r.ok ? '✓ ' : '✗ ') + r.index + '. ' + trunc(cmdLine, 80) + ' — ' + r.message + (r.ms > 0 ? ' (' + r.ms + 'ms)' : ''));
      if (!r.ok && r.screenshot) lines.push('    screenshot: ' + r.screenshot);
    }
    lines.push(`${passed ? 'PASS' : 'FAIL'}: ${okCount}/${results.length} steps in ${totalMs}ms`);
    lines.push('Report: ' + report.reportPath);
    if (report.junitPath) lines.push('JUnit: ' + report.junitPath);
    const mdLines = ['# ai-debug run: ' + scName, '', `**${passed ? 'PASS' : 'FAIL'}** — ${okCount}/${results.length} steps, ${totalMs} ms`, '', '```'];
    for (const r of results) {
      const cmdLine = r.cmd + (r.args.length ? ' ' + r.args.join(' ') : '');
      mdLines.push((r.ok ? 'PASS' : 'FAIL') + ' ' + r.index + '. ' + cmdLine + ' — ' + r.message);
    }
    mdLines.push('```', '');
    if (state.issues.length) {
      mdLines.push('## Runtime issues', '', '```');
      for (const i of state.issues.slice(-30)) mdLines.push(issueLine(i));
      mdLines.push('```', '');
    }
    fs.writeFileSync(mdPath, mdLines.join('\n'));
    return { text: lines.join('\n'), data: report };
  }

  // ---- Android ADB helpers (logcat for CDP sessions, ADB-only fallback) ----
  function adbExec(args, opts = {}) {
    const ad = cfg.adb;
    if (!ad) throw new Error('adb is not available in this session');
    const full = ad.serial ? ['-s', ad.serial, ...args] : args;
    const r = spawnSync(ad.adb || 'adb', full, {
      encoding: opts.encoding === undefined ? 'utf8' : opts.encoding,
      timeout: opts.timeout || 15000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    });
    if (r.error) throw new Error('adb failed: ' + r.error.message);
    return r;
  }

  function devicePid() {
    try { return adbExec(['shell', 'pidof', cfg.adb.pkg]).stdout.trim().split(/\s+/)[0] || ''; } catch { return ''; }
  }

  function adbLogcatText(flags) {
    if (flags.clear) { try { adbExec(['logcat', '-c']); } catch {} }
    const limit = Number(flags.limit) || 100;
    const pid = devicePid();
    const args = ['logcat', '-d', '-t', String(limit)];
    if (pid) args.push('--pid=' + pid);
    const r = adbExec(args, { timeout: 20000 });
    let lines = String(r.stdout || '').split(/\r?\n/).filter((l) => l.trim() && !/^--------- beginning of/.test(l));
    if (flags.level) {
      const lv = String(flags.level).toUpperCase()[0];
      lines = lines.filter((l) => new RegExp('^\\S+\\s+\\S+\\s+[VDIWEF]/').test(l) && l.includes(' ' + lv + '/'));
    }
    if (flags.grep) lines = lines.filter((l) => l.toLowerCase().includes(String(flags.grep).toLowerCase()));
    lines = lines.slice(-limit);
    return { text: lines.length ? lines.join('\n') : '(no logcat lines)', data: lines };
  }

  function xmlUnescape(s) {
    return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }

  function adbUiSnapshot() {
    try { adbExec(['shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml'], { timeout: 15000 }); } catch {}
    const r = adbExec(['shell', 'cat', '/sdcard/window_dump.xml'], { timeout: 15000 });
    const xml = String(r.stdout || '');
    const m = xml.match(/<node\b[^>]*>/g) || [];
    state.adbNodes = new Map();
    const rows = [];
    let idx = 0;
    for (const tag of m) {
      const attr = (name) => {
        const mm = tag.match(new RegExp('\\b' + name + '="([^"]*)"'));
        return mm ? xmlUnescape(mm[1]) : '';
      };
      const text = attr('text').trim();
      const desc = attr('content-desc').trim();
      const rid = attr('resource-id').trim();
      const cls = attr('class').trim();
      const clickable = attr('clickable') === 'true';
      const b = attr('bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
      if (!b) continue;
      const x1 = Number(b[1]), y1 = Number(b[2]), x2 = Number(b[3]), y2 = Number(b[4]);
      const label = text || desc || '';
      if (!label && !clickable) continue;
      if (label.length > 160) continue;
      const ref = 'u' + (++idx);
      const cx = Math.round((x1 + x2) / 2), cy = Math.round((y1 + y2) / 2);
      state.adbNodes.set(ref, { ref, x: cx, y: cy, text: label, id: rid, cls, clickable });
      rows.push({ ref, label, id: rid, cls: cls.split('.').pop(), clickable, x: cx, y: cy, w: x2 - x1, h: y2 - y1 });
    }
    return rows;
  }

  function formatAdbSnapshot(rows) {
    const lines = ['mode: adb-only (no WebView CDP)', 'UI nodes: ' + rows.length];
    for (const r of rows) {
      lines.push('[' + r.ref + '] ' + (r.clickable ? 'clickable' : 'node') + ' ' + JSON.stringify(r.label) + (r.id ? ' #' + r.id : '') + ' @' + r.x + ',' + r.y + ' ' + r.w + 'x' + r.h + (r.cls ? ' <' + r.cls + '>' : ''));
    }
    return lines.join('\n');
  }

  const adbHandlers = {
    async status() {
      const pid = devicePid();
      const data = { mode: 'adb', connected: false, adb: cfg.adb, pid, devices: cfg.adb };
      const lines = ['mode: adb-only (WebView CDP unavailable)', 'device: ' + cfg.adb.serial + ' pkg=' + cfg.adb.pkg + ' pid=' + (pid || '?'),
        'available: snapshot/ui, click, tap, swipe, text, press, screenshot, logcat, status'];
      return { text: lines.join('\n'), data };
    },
    async snapshot() {
      const rows = adbUiSnapshot();
      return { text: formatAdbSnapshot(rows), data: { mode: 'adb', items: rows } };
    },
    async ui() { return adbHandlers.snapshot(); },
    async click(args) {
      if (!args.length) throw new Error('click (adb): pass uN ref from snapshot or visible text');
      const target = args[0];
      let node = state.adbNodes.get(target);
      if (!node) {
        if (!state.adbNodes.size) adbUiSnapshot();
        const q = target.toLowerCase();
        const nodes = Array.from(state.adbNodes.values());
        node = nodes.find((n) => n.text.toLowerCase() === q) || nodes.find((n) => n.text.toLowerCase().includes(q));
      }
      if (!node) throw new Error('adb-only: node not found: ' + target + ' (run snapshot first)');
      adbExec(['shell', 'input', 'tap', String(node.x), String(node.y)]);
      await sleep(180);
      return { text: `tapped ${JSON.stringify(node.text)} @${node.x},${node.y}`, data: node };
    },
    async tap(args) {
      const x = Number(args[0]), y = Number(args[1]);
      if (!isFinite(x) || !isFinite(y)) throw new Error('tap (adb): pass x y in device pixels');
      adbExec(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
      await sleep(120);
      return { text: `tapped @${Math.round(x)},${Math.round(y)}`, data: { x, y } };
    },
    async swipe(args) {
      const [x1, y1, x2, y2] = args.slice(0, 4).map(Number);
      const dur = Number(args[4]) || 300;
      if ([x1, y1, x2, y2].some((v) => !isFinite(v))) throw new Error('swipe (adb): pass x1 y1 x2 y2 [ms]');
      adbExec(['shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(dur)]);
      await sleep(150);
      return { text: `swiped ${x1},${y1} -> ${x2},${y2} (${dur}ms)`, data: { x1, y1, x2, y2, dur } };
    },
    async text(args) {
      if (!args.length) throw new Error('text (adb): pass text');
      const s = args.join(' ').replace(/%/g, '\\%').replace(/ /g, '%s').replace(/([()<>|;&*\\~"'`$!])/g, '\\$1');
      adbExec(['shell', 'input', 'text', s]);
      await sleep(120);
      return { text: 'typed text (adb)', data: { length: args.join(' ').length } };
    },
    async fill(args) {
      if (args.length < 2) throw new Error('fill (adb): pass uN <text>');
      await adbHandlers.click([args[0]]);
      return adbHandlers.text([args.slice(1).join(' ')]);
    },
    async press(args) {
      if (!args.length) throw new Error('press (adb): pass key (Enter, Back, Home, Tab, Delete, ArrowDown, ...)');
      const map = {
        Enter: 'KEYCODE_ENTER', Tab: 'KEYCODE_TAB', Escape: 'KEYCODE_BACK', Esc: 'KEYCODE_BACK', Back: 'KEYCODE_BACK',
        Home: 'KEYCODE_HOME', Backspace: 'KEYCODE_DEL', Delete: 'KEYCODE_FORWARD_DEL', ArrowUp: 'KEYCODE_DPAD_UP',
        ArrowDown: 'KEYCODE_DPAD_DOWN', ArrowLeft: 'KEYCODE_DPAD_LEFT', ArrowRight: 'KEYCODE_DPAD_RIGHT', Space: 'KEYCODE_SPACE',
      };
      const key = args[0];
      if (key.length === 1) return adbHandlers.text([key]);
      adbExec(['shell', 'input', 'keyevent', map[key] || key]);
      await sleep(100);
      return { text: 'pressed ' + key, data: { key } };
    },
    async key(args) { return adbHandlers.press(args); },
    async back() { adbExec(['shell', 'input', 'keyevent', 'KEYCODE_BACK']); await sleep(150); return { text: 'back (adb)', data: {} }; },
    async home() { adbExec(['shell', 'input', 'keyevent', 'KEYCODE_HOME']); await sleep(150); return { text: 'home (adb)', data: {} }; },
    async screenshot() {
      const r = adbExec(['exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 20000 });
      const buf = r.stdout;
      if (!Buffer.isBuffer(buf) || buf.length < 24) throw new Error('adb screenshot failed: ' + String(r.stderr || '').slice(0, 200));
      let width = 0, height = 0;
      if (buf.readUInt32BE(0) === 0x89504e47) { width = buf.readUInt32BE(16); height = buf.readUInt32BE(20); }
      return { screenshot: { base64: buf.toString('base64'), width, height, bytes: buf.length, defaultName: 'shot-' + stamp() + '.png' } };
    },
    async logcat(args, flags) { return adbLogcatText(flags); },
    async logs(args, flags) { return adbLogcatText(flags); },
    async errors(args, flags) { return adbLogcatText({ ...flags, level: flags.level || 'E' }); },
    async wait(args) {
      const ms = Number(args[0] || 500);
      await sleep(Math.max(0, Math.min(60000, ms)));
      return { text: 'waited ' + ms + 'ms', data: { waited: ms } };
    },
  };

  function outPath(p, defaultRel) {
    const raw = typeof p === 'string' && p ? p : defaultRel;
    return path.resolve(REPO, raw);
  }

  async function collectPerf() {
    await ensureConnected();
    const cm = {};
    try { await state.cdp.send('Performance.enable'); } catch {}
    try {
      const r = await state.cdp.send('Performance.getMetrics');
      for (const m of (r.metrics || [])) cm[m.name] = m.value;
    } catch {}
    const page = await callPage(pagePerfData);
    const ms = (v) => Math.round((Number(v) || 0) * 1000 * 10) / 10;
    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const metrics = {
      script_ms: ms(cm.ScriptDuration), task_ms: ms(cm.TaskDuration),
      layout_ms: ms(cm.LayoutDuration), recalc_style_ms: ms(cm.RecalcStyleDuration),
      layout_count: Math.round(cm.LayoutCount || 0), recalc_style_count: Math.round(cm.RecalcStyleCount || 0),
      nodes: Math.round(cm.Nodes || page.dom.nodes || 0), js_event_listeners: Math.round(cm.JSEventListeners || 0),
      documents: Math.round(cm.Documents || 0), frames: Math.round(cm.Frames || 0),
      js_heap_used_mb: r2((cm.JSHeapUsedSize || 0) / 1048576),
      js_heap_total_mb: r2((cm.JSHeapTotalSize || 0) / 1048576),
    };
    const resources = page.resources || [];
    const resourcesSummary = {
      requests: resources.length,
      transfer_kb: r2(resources.reduce((a, r) => a + r.transfer, 0) / 1024),
      decoded_kb: r2(resources.reduce((a, r) => a + r.decoded, 0) / 1024),
      byType: page.resourceSummary || {},
    };
    return {
      url: page.url, title: page.title, fetchedAt: new Date().toISOString(),
      timings: page.nav, paints: page.paints, lcp_ms: page.lcp, cls: page.cls,
      longtasks: page.longtasks, metrics, resourcesSummary, dom: page.dom, visibility: page.visibility,
    };
  }

  function perfScalars(d) {
    return {
      ttfb_ms: d.timings ? d.timings.ttfb : 0,
      dcl_ms: d.timings ? d.timings.dcl : 0,
      load_ms: d.timings ? d.timings.load : 0,
      fcp_ms: (d.paints && d.paints['first-contentful-paint']) || 0,
      lcp_ms: d.lcp_ms || 0,
      cls: d.cls || 0,
      longtask_count: d.longtasks ? d.longtasks.count : 0,
      longtask_max_ms: d.longtasks ? d.longtasks.max : 0,
      longtask_total_ms: d.longtasks ? d.longtasks.total : 0,
      script_ms: d.metrics.script_ms, task_ms: d.metrics.task_ms,
      layout_ms: d.metrics.layout_ms, recalc_style_ms: d.metrics.recalc_style_ms,
      js_heap_used_mb: d.metrics.js_heap_used_mb, nodes: d.metrics.nodes,
      js_event_listeners: d.metrics.js_event_listeners,
      requests: d.resourcesSummary.requests, transfer_kb: d.resourcesSummary.transfer_kb,
    };
  }

  function formatPerfText(d) {
    const t = d.timings || {};
    const p = d.paints || {};
    const m = d.metrics;
    const r = d.resourcesSummary;
    const lines = ['Perf: ' + d.url + (d.title ? ' "' + d.title + '"' : '')];
    lines.push(`Navigation: ttfb=${t.ttfb || 0}ms dcl=${t.dcl || 0}ms load=${t.load || 0}ms duration=${t.duration || 0}ms transfer=${t.transfer || 0}B decoded=${t.decoded || 0}B`);
    lines.push(`Paint: fcp=${p['first-contentful-paint'] || 0}ms fp=${p['first-paint'] || 0}ms LCP=${d.lcp_ms || 0}ms CLS=${d.cls || 0}`);
    lines.push(`Long tasks: count=${d.longtasks.count} total=${d.longtasks.total}ms max=${d.longtasks.max}ms`);
    lines.push(`Main thread: script=${m.script_ms}ms task=${m.task_ms}ms layout=${m.layout_ms}ms (${m.layout_count}) style=${m.recalc_style_ms}ms (${m.recalc_style_count})`);
    lines.push(`Memory: js_heap=${m.js_heap_used_mb}/${m.js_heap_total_mb}MB nodes=${m.nodes} listeners=${m.js_event_listeners} documents=${m.documents}`);
    lines.push(`Resources: ${r.requests} requests, transfer=${r.transfer_kb}KB decoded=${r.decoded_kb}KB`);
    const types = Object.entries(r.byType || {}).map(([k, v]) => `${k}:${v.count}/${Math.round(v.transfer / 1024 * 10) / 10}KB/${v.duration}ms`);
    if (types.length) lines.push('By type: ' + types.join('  '));
    return lines.join('\n');
  }

  function analyzeCpuProfile(profile, topN = 15) {
    const nodes = new Map();
    for (const n of profile.nodes || []) nodes.set(n.id, n);
    const selfMicros = new Map();
    const samples = profile.samples || [];
    const deltas = profile.timeDeltas || [];
    let totalMicros = 0;
    for (let i = 0; i < samples.length; i++) {
      const id = samples[i];
      const dt = deltas[i] || 0;
      if (id == null) continue;
      selfMicros.set(id, (selfMicros.get(id) || 0) + dt);
      totalMicros += dt;
    }
    if (!totalMicros) {
      for (const n of profile.nodes || []) {
        if (n.hitCount) { const dt = n.hitCount * 500; selfMicros.set(n.id, dt); totalMicros += dt; }
      }
    }
    const rows = [];
    for (const [id, us] of selfMicros) {
      const n = nodes.get(id);
      if (!n) continue;
      const cf = n.callFrame || {};
      rows.push({
        func: cf.functionName || '(anonymous)', url: cf.url || '',
        line: cf.lineNumber >= 0 ? cf.lineNumber + 1 : 0,
        selfMs: Math.round(us / 1000 * 10) / 10,
        selfPct: totalMicros ? Math.round(us / totalMicros * 1000) / 10 : 0,
      });
    }
    rows.sort((a, b) => b.selfMs - a.selfMs);
    return { durationMs: Math.round(totalMicros / 1000 * 10) / 10, samples: samples.length, top: rows.slice(0, topN) };
  }

  function mergeIntervals(ranges) {
    if (!ranges || !ranges.length) return [];
    const a = ranges.map((r) => [r[0], r[1]]).filter((r) => r[1] > r[0]).sort((x, y) => x[0] - y[0]);
    if (!a.length) return [];
    const out = [a[0].slice()];
    for (let i = 1; i < a.length; i++) {
      const [s, e] = a[i];
      const last = out[out.length - 1];
      if (s <= last[1]) { if (e > last[1]) last[1] = e; } else out.push([s, e]);
    }
    return out;
  }

  function bytesOfIntervals(ranges) {
    let n = 0;
    for (const r of ranges) n += Math.max(0, r[1] - r[0]);
    return n;
  }

  function covUnionFromResult(result) {
    const map = new Map();
    for (const s of (result || [])) {
      if (!s.url || /^devtools:/.test(s.url)) continue;
      let total = 0;
      const ranges = [];
      for (const fn of (s.functions || [])) {
        for (const r of (fn.ranges || [])) {
          if (r.endOffset > total) total = r.endOffset;
          if (r.count > 0 && r.endOffset > r.startOffset) ranges.push([r.startOffset, r.endOffset]);
        }
      }
      if (!total) continue;
      const prev = map.get(s.url) || { total: 0, ranges: [] };
      prev.total = Math.max(prev.total, total);
      prev.ranges = mergeIntervals(prev.ranges.concat(ranges));
      map.set(s.url, prev);
    }
    return map;
  }

  function mergeCoverageUnion(union, snap) {
    let gain = 0;
    for (const [url, cur] of snap) {
      const prev = union.get(url);
      const before = prev ? bytesOfIntervals(prev.ranges) : 0;
      const combined = mergeIntervals((prev ? prev.ranges : []).concat(cur.ranges));
      gain += Math.max(0, bytesOfIntervals(combined) - before);
      union.set(url, { total: Math.max(prev ? prev.total : 0, cur.total), ranges: combined });
    }
    return gain;
  }

  function substValue(v, vars) {
    if (typeof v === 'string') {
      return v.replace(/\{\{([\w.-]+)\}\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
    }
    if (Array.isArray(v)) return v.map((x) => substValue(x, vars));
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) o[k] = substValue(val, vars);
      return o;
    }
    return v;
  }

  function storeBugReport(name, report, textLines) {
    ensureDir(BUGS_DIR);
    ensureDir(REPORTS_DIR);
    const base = String(name).replace(/[^\w.-]+/g, '_') + '-' + stamp();
    const jsonPath = path.join(BUGS_DIR, base + '.json');
    const mdPath = path.join(REPORTS_DIR, base + '.md');
    const htmlPath = path.join(REPORTS_DIR, base + '.html');
    report.reportPath = path.relative(REPO, jsonPath);
    report.markdownPath = path.relative(REPO, mdPath);
    report.htmlPath = path.relative(REPO, htmlPath);
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n');
    const md = ['# ' + name, '', '```', ...(textLines || []), '```', ''];
    if (report.bugs && report.bugs.length) {
      md.push('## Bugs', '');
      for (const b of report.bugs) {
        md.push('- **' + (b.severity || 'warn') + '** #' + b.id + ' [' + b.kind + '] step ' + b.step + ': ' + b.message + (b.screenshot ? ' — `' + b.screenshot + '`' : ''));
      }
      md.push('');
    }
    fs.writeFileSync(mdPath, md.join('\n'));
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const imgTag = (rel) => {
      if (!rel) return '';
      try {
        const buf = fs.readFileSync(path.resolve(REPO, rel));
        return `<img src="data:image/png;base64,${buf.toString('base64')}" alt="${esc(rel)}">`;
      } catch { return `<code>${esc(rel)}</code>`; }
    };
    const html = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(name) + '</title>',
      '<style>body{font:14px/1.45 system-ui,sans-serif;margin:24px;max-width:1100px;color:#1b1b1b;background:#faf9f6}h1{margin:0 0 8px}pre{background:#eee;padding:12px;overflow:auto;font-size:12px}article{border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0;background:#fff}img{max-width:100%;border:1px solid #ccc;margin-top:8px}.err{color:#b00020;font-weight:700}.warn{color:#9a6700;font-weight:700}.ok{color:#1a7f37;font-weight:700}details{margin-top:8px}</style></head><body>',
      '<h1>' + esc(name) + '</h1>',
      '<p>' + (report.passed === false ? '<span class="err">FAIL</span>' : report.passed === true ? '<span class="ok">PASS</span>' : '') + ' ' + (report.kind ? esc(report.kind) : '') + (report.url ? ' — ' + esc(report.url) : (report.startUrl ? ' — ' + esc(report.startUrl) : '')) + '</p>',
      '<pre>' + esc((textLines || []).join('\n')) + '</pre>'];
    for (const b of (report.bugs || [])) {
      html.push('<article><div class="' + (b.severity === 'error' ? 'err' : 'warn') + '">#' + esc(b.id) + ' [' + esc(b.severity) + '] [' + esc(b.kind) + ']' + (b.step ? ' step ' + esc(b.step) : '') + '</div>');
      html.push('<div>' + esc(b.message) + '</div>');
      if (b.locator) html.push('<div><code>' + esc(b.locator) + '</code></div>');
      if (b.screenshot) html.push(imgTag(b.screenshot));
      if (b.reproSteps) html.push('<details><summary>Repro steps (' + b.reproSteps.length + ')</summary><pre>' + esc(JSON.stringify(b.reproSteps, null, 2)) + '</pre></details>');
      html.push('</article>');
    }
    for (const r of (report.results || [])) {
      html.push('<article><div class="' + (r.ok ? 'ok' : 'err') + '">' + (r.ok ? 'PASS' : 'FAIL') + ' ' + esc(r.key) + '</div>' +
        (r.diffPercent !== undefined ? '<div>diff=' + esc(r.diffPercent) + '% (limit ' + esc(r.limit) + '%)</div>' : '') +
        (r.error ? '<div>' + esc(r.error) + '</div>' : '') +
        (r.diffFile ? imgTag(r.diffFile) : '') + '</article>');
    }
    html.push('<details><summary>Raw JSON report</summary><pre>' + esc(JSON.stringify(report, null, 2)) + '</pre></details>');
    html.push('</body></html>');
    fs.writeFileSync(htmlPath, html.join('\n'));
    return { reportPath: report.reportPath, markdownPath: report.markdownPath, htmlPath: report.htmlPath };
  }

  function parseStepsFlag(str) {
    if (!str) return [];
    return String(str).split(';').map((s) => s.trim()).filter(Boolean).map((s) => normalizeStep(s));
  }

  async function crawlWithInvariants(maxPages, flags) {
    const startUrl = (await getPageState()).url;
    let origin;
    try { origin = new URL(startUrl).origin; } catch { throw new Error('bugtest crawl: current page has no http(s) URL'); }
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
      try {
        if (!first) await navigateAndWait(url, 160);
        else await settle(120);
        first = false;
        const info = await callPage(pageState);
        const links = await callPage(pageLinks);
        try { await callPage(pageScrollThrough, { step: 0.8, delay: 15 }); } catch {}
        const checks = await callPage(pageAudit, { minTap: Number(flags['tap-min']) || 44, checkLinks: !!flags.links });
        const inv = await callPage(pageInvariants);
        await sleep(60);
        const runtime = state.issues.slice(mark);
        const issues = checks.issues.concat(inv.issues || []).map((i) => ({ ...i, source: 'page' }));
        for (const r of runtime) issues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
        const counts = { error: 0, warn: 0, info: 0 };
        for (const i of issues) { if (i.severity === 'error') counts.error++; else if (i.severity === 'warn') counts.warn++; else counts.info++; }
        let shot = '';
        if (flags.shots) {
          const s = await takeScreenshotData({});
          ensureDir(SHOTS_DIR);
          const f = path.join(SHOTS_DIR, 'crawl-' + String(pages.length + 1).padStart(2, '0') + '-' + stamp() + '.png');
          fs.writeFileSync(f, Buffer.from(s.base64, 'base64'));
          shot = path.relative(REPO, f);
        }
        pages.push({ url: info.url, title: info.title, counts, issues, screenshot: shot });
        for (const l of links) {
          try {
            const u = new URL(l.href);
            if (u.origin !== origin) continue;
            const clean = u.href.split('#')[0];
            if (!visited.has(clean) && !queue.includes(clean) && queue.length < maxPages * 8) queue.push(clean);
          } catch {}
        }
      } catch (e) {
        pages.push({ url, title: '', error: e.message, counts: { error: 1, warn: 0, info: 0 }, issues: [{ severity: 'error', type: 'navigation', message: e.message, locator: url, source: 'runtime' }] });
        first = false;
      }
    }
    try { await navigateAndWait(startUrl, 100); } catch {}
    return { startUrl, pages };
  }

  function loadAllowlist(flags) {
    const files = [];
    if (flags.allowlist) files.push(String(flags.allowlist));
    if (flags.known) files.push(String(flags.known));
    const pats = [];
    for (const f of files) {
      const p = path.resolve(REPO, f);
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch (e) { throw new Error('cannot read allowlist ' + p + ': ' + e.message); }
      let items = [];
      const trimmed = text.trim();
      if (trimmed.startsWith('[')) { try { items = JSON.parse(trimmed); } catch { items = trimmed.split(/\r?\n/); } }
      else items = trimmed.split(/\r?\n/);
      for (const it of items) {
        const s = String(it || '').trim();
        if (!s || s.startsWith('#')) continue;
        try {
          if (s.length > 2 && s.startsWith('/') && s.lastIndexOf('/') > 0) {
            const end = s.lastIndexOf('/');
            pats.push(new RegExp(s.slice(1, end), s.slice(end + 1) || 'i'));
          } else {
            pats.push(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
          }
        } catch {}
      }
    }
    return pats;
  }

  function isKnownBug(b, pats) {
    if (!pats || !pats.length) return false;
    const hay = [b.kind, b.message, b.locator, b.url, b.element ? (b.element.role + ' ' + b.element.name) : ''].filter(Boolean).join(' ');
    return pats.some((re) => re.test(hay));
  }

  function reproFromActions(actions) {
    const out = [{ cmd: 'storage', args: ['clear', 'all'] }];
    for (const a of actions) {
      out.push({ cmd: 'snapshot', args: [], flags: { limit: 200 } });
      out.push({ cmd: a.cmd, args: a.args, ...(a.flags && Object.keys(a.flags).length ? { flags: a.flags } : {}) });
    }
    return out;
  }

  function pathOfUrl(u) {
    try { const x = new URL(u); return x.pathname + x.search + x.hash; } catch { return u; }
  }

  function bugSignature(b) {
    if (b.kind === 'dead-control' && b.element) return b.kind + '|' + (b.element.role || '') + '|' + (b.element.name || '');
    return (b.kind || '') + '|' + (b.message || '');
  }

  async function replayBug(steps, bug, startUrl, flags = {}) {
    const list = steps.map((st) => normalizeStep(st));
    state.logs = []; state.issues = []; state.requestLog = []; state.requests.clear(); state.lastMark = 0;
    try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {}
    await navigateAndWait(startUrl, 100);
    for (const st of list) {
      const mark = state.issues.length;
      let sigBefore = null, clickedInfo = null;
      if (bug.kind === 'dead-control' && st.cmd === 'click') {
        try { sigBefore = await callPage(pageSignature); } catch {}
        try { clickedInfo = await callPage(pageTargetInfo, st.args[0], Number(st.flags && st.flags.nth) || 0); } catch {}
      }
      let actErr = null;
      try { await handleCommand(st.cmd, st.args, { ...(st.flags || {}), timeout: 0 }); await settle(60); }
      catch (e) { actErr = e; }
      if (actErr && bug.kind === 'action-error') {
        const expected = String(bug.message || '').replace(/^[^\s]+ failed:\s*/, '');
        const got = String(actErr.message || actErr);
        if (got === expected || got.includes(expected) || expected.includes(got)) return true;
      }
      if (bug.kind === 'dead-control' && st.cmd === 'click' && sigBefore && clickedInfo) {
        let sigAfter = null;
        try { sigAfter = await callPage(pageSignature); } catch {}
        if (sigAfter && sigAfter.hash === sigBefore.hash && sigAfter.url === sigBefore.url) {
          const nm = bug.element && bug.element.name;
          if (!nm || nm === clickedInfo.name) return true;
        }
      }
      for (const iss of state.issues.slice(mark)) {
        const msg = (iss.kind || 'issue') + ': ' + iss.text;
        if (bug.kind && bug.kind.startsWith('runtime-') && msg === bug.message) return true;
        if (bug.kind === 'http' && msg.includes('HTTP ')) { if (bug.message === msg || (bug.url && iss.url === bug.url)) return true; }
      }
      if (flags.maxReproMs && Date.now() > flags.maxReproMs) break;
    }
    return false;
  }

  async function runBugMinimize(flags, fileArg, bugIdx) {
    await ensureConnected();
    let file = fileArg ? path.resolve(REPO, fileArg) : '';
    if (!file) {
      let files = [];
      try { files = fs.readdirSync(BUGS_DIR).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(BUGS_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t); } catch {}
      if (!files.length) throw new Error('bugtest minimize: no reports in .aidebug/bugs');
      file = path.join(BUGS_DIR, files[0].f);
    }
    let rep;
    try { rep = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('cannot read report ' + file + ': ' + e.message); }
    if (!Array.isArray(rep.bugs) || !rep.bugs.length) throw new Error('bugtest minimize: report has no bugs: ' + file);
    let bug;
    if (bugIdx) bug = rep.bugs.find((b) => b.id === Number(bugIdx));
    if (!bug) bug = rep.bugs.find((b) => b.severity === 'error') || rep.bugs[0];
    if (!bug.reproSteps || !bug.reproSteps.length) throw new Error('bug #' + bug.id + ' has no reproSteps');
    let startPath = rep.startedPath || bug.startUrl || '';
    if (!startPath && rep.startedUrl) startPath = pathOfUrl(rep.startedUrl);
    if (!startPath) throw new Error('report has no start URL');
    const base = currentBase() && /^https?:/i.test(currentBase()) ? currentBase() : state.serverUrl;
    const startUrl = new URL(startPath, base).href;
    const prevRunning = state.runningScenario, prevRecorder = state.recorder;
    state.runningScenario = true; state.recorder = null;
    try {
      if (!(await replayBug(bug.reproSteps, bug, startUrl))) throw new Error('bug #' + bug.id + ' did not reproduce from its repro steps');
      let current = bug.reproSteps.map((s) => JSON.parse(JSON.stringify(s)));
      const originalLen = current.length;
      const maxRuns = Math.max(1, Number(flags['max-runs']) || 35);
      let runs = 1, n = 2;
      while (current.length >= 2 && runs < maxRuns) {
        const chunkSize = Math.ceil(current.length / n);
        let reduced = false;
        for (let st = 0; st < current.length && runs < maxRuns; st += chunkSize) {
          const candidate = current.slice(0, st).concat(current.slice(st + chunkSize));
          if (!candidate.length) continue;
          runs++;
          if (await replayBug(candidate, bug, startUrl)) { current = candidate; n = Math.max(n - 1, 2); reduced = true; break; }
        }
        if (!reduced) { if (n >= current.length) break; n = Math.min(n * 2, current.length); }
      }
      const out = flags.out ? path.resolve(REPO, flags.out) : path.join(BUGS_DIR, 'minimized-' + String(bug.kind).replace(/[^\w.-]+/g, '_') + '-' + stamp() + '.json');
      ensureDir(path.dirname(out));
      const scenario = { name: 'minimized-' + bug.kind, url: startPath, steps: current };
      fs.writeFileSync(out, JSON.stringify(scenario, null, 2) + '\n');
      const lines = [`Minimized bug #${bug.id} [${bug.kind}]: ${originalLen} -> ${current.length} steps (${runs} runs)`, 'Scenario: ' + path.relative(REPO, out), 'Bug: ' + bug.message];
      for (const s of current) lines.push('  ' + s.cmd + (s.args && s.args.length ? ' ' + s.args.join(' ') : ''));
      return { text: lines.join('\n'), data: { bug: { id: bug.id, kind: bug.kind, message: bug.message }, originalSteps: originalLen, minimizedSteps: current.length, runs, scenarioPath: path.relative(REPO, out), steps: current } };
    } finally {
      state.runningScenario = prevRunning; state.recorder = prevRecorder;
    }
  }

  function compareBugReports(oldRep, newRep, knownPats) {
    const mapBugs = (rep) => {
      const m = new Map();
      for (const b of (rep.bugs || [])) { const sig = bugSignature(b); const e = m.get(sig) || { sig, bug: b, count: 0 }; e.count++; e.bug = b; m.set(sig, e); }
      return m;
    };
    const a = mapBugs(oldRep), b = mapBugs(newRep);
    const newBugs = [], fixed = [], persisted = [], known = [];
    for (const [sig, e] of b) {
      if (a.has(sig)) persisted.push({ sig, bug: e.bug, oldCount: a.get(sig).count, newCount: e.count });
      else if (isKnownBug(e.bug, knownPats)) known.push({ sig, bug: e.bug });
      else newBugs.push({ sig, bug: e.bug });
    }
    for (const [sig, e] of a) if (!b.has(sig)) fixed.push({ sig, bug: e.bug });
    return { newBugs, fixed, persisted, known };
  }

  async function runBugCrawl(flags) {
    await ensureConnected();
    const maxPages = Number(flags['max-pages'] ?? 12) || 12;
    const allow = loadAllowlist(flags);
    const { startUrl, pages } = await crawlWithInvariants(maxPages, flags);
    const bugs = [];
    const seen = new Map();
    for (const p of pages) {
      for (const i of p.issues) {
        const key = (i.severity || 'warn') + '|' + (i.type || '') + '|' + (i.message || '') + '|' + (i.source || '');
        if (seen.has(key)) { const b = seen.get(key); b.count = (b.count || 1) + 1; if (!b.pages.includes(p.url)) b.pages.push(p.url); continue; }
        const b = {
          id: bugs.length + 1, kind: i.type || 'issue', severity: i.severity === 'error' ? 'error' : 'warn',
          message: i.message || '', locator: i.locator || '', source: i.source || 'page', pages: [p.url],
          screenshot: p.screenshot || undefined,
        };
        if (isKnownBug(b, allow)) b.known = true;
        seen.set(key, b); bugs.push(b);
      }
    }
    const active = bugs.filter((b) => !b.known);
    const errors = active.filter((b) => b.severity === 'error').length;
    const warnings = active.length - errors;
    const passed = errors === 0 && !(flags.strict && warnings > 0);
    const report = { kind: 'crawl', name: 'bugtest-crawl', startUrl, startedPath: pathOfUrl(startUrl), pages: pages.length, passed, errors, warnings, bugs, crawled: pages, finishedAt: new Date().toISOString() };
    const lines = [`Bugtest crawl — ${passed ? 'PASS' : 'FAIL'} (${pages.length} pages, ${errors} errors, ${warnings} warnings${bugs.length - active.length ? ', ' + (bugs.length - active.length) + ' known' : ''})`];
    for (const p of pages) lines.push((p.counts.error ? '✗ ' : '✓ ') + p.url + (p.title ? ' "' + p.title + '"' : '') + ' — ' + p.counts.error + 'E/' + p.counts.warn + 'W' + (p.screenshot ? ' · ' + p.screenshot : ''));
    for (const b of bugs.slice(0, 30)) lines.push(`  ${b.known ? '·' : (b.severity === 'error' ? '✗' : '!')}${b.known ? ' [known]' : ''} [${b.kind}] ${trunc(b.message, 140)}` + (b.locator && !/^https?:/.test(b.locator) ? ' — ' + trunc(b.locator, 80) : ''));
    if (bugs.length > 30) lines.push(`  … ${bugs.length - 30} more in report`);
    const saved = storeBugReport('bugtest-crawl', report, lines);
    report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath; report.htmlPath = saved.htmlPath;
    lines.push('Report: ' + report.reportPath + ' · ' + report.markdownPath);
    return { text: lines.join('\n'), data: report };
  }

  async function runBugProps(spec, flags, file) {
    await ensureConnected();
    const name = flags.name || spec.name || (file ? path.basename(file, '.json') : 'props');
    let cases = [];
    if (Array.isArray(spec.cases)) {
      for (const c of spec.cases) cases.push({ name: c.name || ('case-' + (cases.length + 1)), vars: c.vars || {} });
    }
    if (spec.dimensions && typeof spec.dimensions === 'object') {
      const keys = Object.keys(spec.dimensions);
      let combos = [{}];
      for (const k of keys) {
        const vals = Array.isArray(spec.dimensions[k]) ? spec.dimensions[k] : [spec.dimensions[k]];
        const next = [];
        for (const c of combos) for (const v of vals) next.push({ ...c, [k]: String(v) });
        combos = next;
      }
      for (const vars of combos) cases.push({ name: keys.map((k) => k + '=' + vars[k]).join(','), vars });
    }
    if (!cases.length) cases.push({ name: 'case-1', vars: {} });
    const maxCases = Math.max(1, Number(flags['max-cases']) || Number(spec.maxCases) || 25);
    if (cases.length > maxCases) {
      if (flags.sample) {
        const rng = makeRng(Number(flags.seed) || 1);
        for (let i = cases.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cases[i], cases[j]] = [cases[j], cases[i]]; }
      }
      cases = cases.slice(0, maxCases);
    }
    const stepsRaw = Array.isArray(spec.steps) ? spec.steps : [];
    const invariantsRaw = Array.isArray(spec.invariants) ? spec.invariants : [];
    const clean = spec.clean !== false && !flags['no-clean'];
    const failOnErrors = spec.allowErrors !== true;
    const startPage = await getPageState();
    const startBase = startPage.url && startPage.url !== 'about:blank' ? startPage.url : (state.serverUrl || 'http://127.0.0.1/');
    const prevRunning = state.runningScenario;
    const prevRecorder = state.recorder;
    state.runningScenario = true;
    state.recorder = null;
    const results = [];
    try {
      for (let ci = 0; ci < cases.length; ci++) {
        const c = cases[ci];
        const t0 = Date.now();
        const entry = { index: ci + 1, name: c.name, vars: c.vars, ok: true, ms: 0, failures: [] };
        state.logs = []; state.issues = []; state.requestLog = []; state.requests.clear(); state.lastMark = 0; state.lastNetActivity = Date.now();
        try {
          if (clean) { try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {} }
          if (spec.url) {
            const urlStr = substValue(String(spec.url), c.vars);
            const url = new URL(urlStr, startBase).href;
            await navigateAndWait(url, 120);
          }
          const list = stepsRaw.concat(invariantsRaw).map((st) => substValue(st, c.vars));
          for (let si = 0; si < list.length; si++) {
            const st = normalizeStep(list[si]);
            try { await handleCommand(st.cmd, st.args, st.flags || {}); }
            catch (e) {
              entry.ok = false;
              entry.failures.push({ step: si + 1, cmd: st.cmd, args: st.args, error: trunc(e && e.message ? e.message : String(e), 400) });
              if (!flags['keep-going']) break;
            }
          }
          if (failOnErrors && !entry.failures.some((f) => f.cmd === 'expect-no-errors')) {
            const errs = state.issues.filter((i) => i.level === 'error');
            if (errs.length) {
              entry.ok = false;
              entry.failures.push({ step: 'runtime', cmd: 'runtime', error: errs.slice(-3).map(issueLine).join(' | ') });
            }
          }
        } catch (e) {
          entry.ok = false;
          entry.failures.push({ step: 0, cmd: 'setup', error: trunc(e && e.message ? e.message : String(e), 400) });
        }
        entry.ms = Date.now() - t0;
        if (!entry.ok && !flags['no-shot']) {
          try {
            if (state.connected) {
              const s = await takeScreenshotData({});
              ensureDir(SHOTS_DIR);
              const f = path.join(SHOTS_DIR, 'props-' + name.replace(/[^\w.-]+/g, '_') + '-' + String(ci + 1).padStart(2, '0') + '.png');
              fs.writeFileSync(f, Buffer.from(s.base64, 'base64'));
              entry.screenshot = path.relative(REPO, f);
            }
          } catch {}
        }
        results.push(entry);
      }
    } finally {
      state.runningScenario = prevRunning;
      state.recorder = prevRecorder;
      try { if (startPage.url && startPage.url !== 'about:blank') await navigateAndWait(startPage.url, 60); } catch {}
    }
    const failed = results.filter((r) => !r.ok).length;
    const passed = failed === 0;
    const report = { kind: 'props', name, passed, total: results.length, failed, cases: results, file: file ? path.relative(REPO, file) : undefined, finishedAt: new Date().toISOString() };
    const lines = [`Props: ${name} — ${passed ? 'PASS' : 'FAIL'} (${results.length - failed}/${results.length} cases)`];
    for (const r of results) {
      lines.push((r.ok ? '✓ ' : '✗ ') + r.index + '. ' + r.name + (r.ok ? ' (' + r.ms + 'ms)' : ' — ' + (r.failures[0] ? r.failures[0].cmd + ': ' + r.failures[0].error : 'failed') + (r.screenshot ? ' [' + r.screenshot + ']' : '')));
    }
    const saved = storeBugReport('props-' + name, report, lines);
    report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath;
    lines.push('Report: ' + report.reportPath);
    return { text: lines.join('\n'), data: report };
  }

  async function runBugFuzz(flags) {
    await ensureConnected();
    const seed = Number(flags.seed) || Math.floor(Math.random() * 1e9);
    const rnd = makeRng(seed);
    const stepsLimit = Math.max(1, Math.min(1000, Number(flags.steps) || 50));
    const startPage = await getPageState();
    const startUrl = startPage.url;
    if (!startUrl || !/^https?:/i.test(startUrl)) throw new Error('bugtest fuzz: current page has no http(s) URL');
    const startOrigin = new URL(startUrl).origin;
    const startPath = pathOfUrl(startUrl);
    const allow = loadAllowlist(flags);
    const avoidRe = flags.avoid ? new RegExp(String(flags.avoid), 'i') : /(удал|очист|сброс|выйти|logout|delete|remove|clear|reset|оплат|купить|заказ|sign\s*out|unsubscribe)/i;
    const parseViewports = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
      const m = x.match(/^(\d+)x(\d+)$/);
      if (!m) throw new Error('bad viewport ' + x + ' (expected WxH)');
      return { w: Number(m[1]), h: Number(m[2]) };
    });
    const vps = flags.viewports ? parseViewports(flags.viewports) : [null];
    const themes = flags.themes ? String(flags.themes).split(',').map((s) => s.trim()).filter(Boolean) : [''];
    const combos = [];
    for (const vp of vps) for (const th of themes) combos.push({ vp, theme: th });
    const origViewport = cfg.mode === 'browser' ? { w: cfg.width, h: cfg.height, scale: cfg.scale, mobile: cfg.mobile } : null;
    const origScheme = state.scheme;
    state.logs = []; state.issues = []; state.requestLog = []; state.requests.clear(); state.lastMark = 0; state.lastNetActivity = Date.now();
    const bugs = [];
    const bugKeys = new Map();
    const actions = [];
    const elementRewards = new Map();
    const elementTries = new Map();
    let coverageOn = false;
    const coverageUnion = new Map();
    let coveredTotal = 0, coverageGain = 0;
    const prevRunning = state.runningScenario;
    const prevRecorder = state.recorder;
    state.runningScenario = true;
    state.recorder = null;

    const applyCombo = async (combo) => {
      if (combo.vp) {
        try {
          await state.cdp.send('Emulation.setDeviceMetricsOverride', {
            width: combo.vp.w, height: combo.vp.h,
            deviceScaleFactor: origViewport ? origViewport.scale : 1,
            mobile: origViewport ? !!origViewport.mobile : !!cfg.mobile,
          });
        } catch {}
      } else if (origViewport) {
        try { await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: origViewport.w, height: origViewport.h, deviceScaleFactor: origViewport.scale, mobile: !!origViewport.mobile }); } catch {}
      }
      try { await applyScheme(combo.theme || 'auto'); } catch {}
    };

    const addBug = async (kind, severity, stepIdx, message, detail, extra = {}) => {
      const key = kind + '|' + message + '|' + (extra.url || '');
      if (bugKeys.has(key)) { const b = bugKeys.get(key); b.count = (b.count || 1) + 1; return b; }
      const b = { id: bugs.length + 1, kind, severity, step: stepIdx, message: trunc(String(message), 500), detail: detail || '', at: new Date().toISOString(), ...extra };
      if (isKnownBug(b, allow)) b.known = true;
      if (bugs.length < 8 && state.connected) {
        try {
          const s = await takeScreenshotData({});
          ensureDir(SHOTS_DIR);
          const f = path.join(SHOTS_DIR, 'bug-fuzz-' + seed + '-' + String(b.id).padStart(2, '0') + '.png');
          fs.writeFileSync(f, Buffer.from(s.base64, 'base64'));
          b.screenshot = path.relative(REPO, f);
        } catch {}
      }
      const actionList = actions.concat(extra.actionStep ? [extra.actionStep] : []);
      b.reproSteps = reproFromActions(actionList);
      b.startUrl = startPath;
      delete b.actionStep;
      bugKeys.set(key, b);
      bugs.push(b);
      return b;
    };

    try {
      if (flags.coverage) {
        await state.cdp.send('Profiler.enable');
        await state.cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
        coverageOn = true;
      }
      let curCombo = -1, curComboStep = 0;
      const stepsPerCombo = Math.max(1, Math.ceil(stepsLimit / combos.length));
      await applyCombo(combos[0]);
      try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {}
      await navigateAndWait(startUrl, 100);
      try { await callPage(pageScrollThrough, { step: 0.8, delay: 20 }); } catch {}
      curCombo = 0;
      const textPool = ['test', '123', '', 'привет', 'a b', '-1', '0', '😀', '<b>x</b>'];
      for (let step = 1; step <= stepsLimit; step++) {
        if (state.closing) break;
        const wantCombo = Math.min(combos.length - 1, Math.floor((step - 1) / stepsPerCombo));
        if (wantCombo !== curCombo) {
          curCombo = wantCombo;
          curComboStep = 0;
          await applyCombo(combos[curCombo]);
          try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {}
          await navigateAndWait(startUrl, 100);
          try { await callPage(pageScrollThrough, { step: 0.8, delay: 20 }); } catch {}
        }
        curComboStep++;
        let sigBefore;
        try { sigBefore = await callPage(pageSignature); }
        catch (e) {
          await addBug('disconnected', 'error', step, 'page evaluation failed before step: ' + e.message, '');
          try { await navigateAndWait(startUrl, 150); } catch {}
          continue;
        }
        let snap;
        try { snap = await snapshot({ limit: 200, maxText: 100 }); }
        catch (e) {
          await addBug('disconnected', 'error', step, 'snapshot failed: ' + e.message, '');
          try { await navigateAndWait(startUrl, 150); } catch {}
          continue;
        }
        const roleSet = new Set(['button', 'link', 'checkbox', 'radio', 'textbox', 'combobox', 'slider', 'switch', 'tab', 'menuitem']);
        const baseItems = snap.items.filter((it) => it.ref && !it.disabled && !it.pressed && !it.selected && roleSet.has(it.role));
        const candidates = baseItems.filter((it) => !avoidRe.test(it.name || '') && !(it.role === 'link' && /^(https?:|mailto:|tel:|javascript:)/i.test(it.href || '')));
        const pool = candidates.length ? candidates : baseItems;
        let chosen = null, action = null;
        const r = rnd();
        if (r < 0.12 || !pool.length) {
          const pick = rnd();
          if (pick < 0.3) action = { cmd: 'press', args: [['Tab', 'Escape', 'ArrowDown', 'ArrowUp'][Math.floor(rnd() * 4)]] };
          else if (pick < 0.55) action = { cmd: 'scroll', args: [String(Math.floor(rnd() * 600) - 250)] };
          else if (pick < 0.70) action = { cmd: 'wait', args: [String(80 + Math.floor(rnd() * 200))] };
          else if (pick < 0.85) action = { cmd: 'reload', args: [] };
          else action = { cmd: 'back', args: [] };
        } else if (r < 0.24) {
          const fields = pool.filter((it) => it.role === 'textbox' || it.role === 'combobox' || it.role === 'slider');
          const f = fields.length ? fields[Math.floor(rnd() * fields.length)] : pool[Math.floor(rnd() * pool.length)];
          const txt = textPool[Math.floor(rnd() * textPool.length)];
          if (f.role === 'textbox' && f.tag !== 'select') action = { cmd: 'fill', args: [f.ref, txt], ...(f.value && rnd() < 0.3 ? { flags: { append: true } } : {}) };
          else action = { cmd: 'click', args: [f.ref] };
          chosen = f;
        } else {
          let total = 0;
          const weights = pool.map((it) => { const key = it.role + '|' + (it.name || ''); const tries = elementTries.get(key) || 0; const reward = elementRewards.get(key) || 0; const w = (1 + reward * 3) / (1 + tries * 0.35); total += w; return w; });
          let t = rnd() * total, idx = 0;
          for (; idx < pool.length; idx++) { t -= weights[idx]; if (t <= 0) break; }
          if (idx >= pool.length) idx = pool.length - 1;
          chosen = pool[idx];
          action = { cmd: 'click', args: [chosen.ref], ...(rnd() < 0.15 ? { flags: { touch: true } } : {}) };
        }
        const actionStep = { cmd: action.cmd, args: action.args, ...(action.flags ? { flags: action.flags } : {}) };
        const issueMark = state.issues.length;
        let ok = true, errMsg = '';
        try { await handleCommand(action.cmd, action.args, action.flags || {}); await settle(100); }
        catch (e) { ok = false; errMsg = e.message; }
        if (!ok) {
          const p = await getPageState();
          await addBug('action-error', 'error', step, action.cmd + ' failed: ' + errMsg, '', { url: p.url || sigBefore.url, actionStep });
          actions.push(actionStep);
          continue;
        }
        let sigAfter;
        try { sigAfter = await callPage(pageSignature); }
        catch (e) {
          await addBug('disconnected', 'error', step, 'page evaluation failed after step: ' + e.message, '', { url: state.currentUrl || sigBefore.url, actionStep });
          actions.push(actionStep);
          try { await navigateAndWait(startUrl, 150); } catch {}
          continue;
        }
        for (const iss of state.issues.slice(issueMark)) {
          await addBug('runtime-' + (iss.kind || 'error'), iss.level === 'warn' ? 'warn' : 'error', step, (iss.kind || 'issue') + ': ' + iss.text, '', { url: iss.url || sigAfter.url, actionStep });
        }
        if (action.cmd === 'click' && chosen) {
          const key = chosen.role + '|' + (chosen.name || '');
          const changed = sigBefore.hash !== sigAfter.hash || sigBefore.url !== sigAfter.url;
          if (!changed && chosen.role !== 'link') {
            await addBug('dead-control', 'warn', step, 'click had no observable effect on ' + chosen.role + ' ' + JSON.stringify(trunc(chosen.name || '', 60)), 'DOM/storage/URL signature unchanged', { url: sigAfter.url, actionStep, element: { role: chosen.role, name: chosen.name || '', id: chosen.id || '' } });
            elementRewards.set(key, (elementRewards.get(key) || 0) - 0.05);
          } else {
            elementTries.set(key, (elementTries.get(key) || 0) + 1);
          }
        }
        if (coverageOn) {
          try {
            const cr = await state.cdp.send('Profiler.takePreciseCoverage');
            const gain = mergeCoverageUnion(coverageUnion, covUnionFromResult(cr.result || []));
            if (gain > 0) {
              coverageGain += gain; coveredTotal = bytesOfIntervals(Array.from(coverageUnion.values()).flatMap((x) => x.ranges));
              if (chosen) { const key = chosen.role + '|' + (chosen.name || ''); elementRewards.set(key, (elementRewards.get(key) || 0) + Math.min(1, gain / 2048)); }
            }
          } catch {}
        }
        actions.push(actionStep);
        const sameOrigin = sigAfter.url && sigAfter.url.startsWith(startOrigin);
        if (!sameOrigin || (curComboStep % 15 === 0)) {
          try { await navigateAndWait(startUrl, 100); curComboStep = 0; } catch {}
        }
      }
    } finally {
      if (coverageOn) { try { await state.cdp.send('Profiler.stopPreciseCoverage'); } catch {} }
      try { await applyScheme(origScheme || 'auto'); } catch {}
      try {
        if (origViewport) await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: origViewport.w, height: origViewport.h, deviceScaleFactor: origViewport.scale, mobile: !!origViewport.mobile });
        else await state.cdp.send('Emulation.clearDeviceMetricsOverride');
      } catch {}
      state.runningScenario = prevRunning;
      state.recorder = prevRecorder;
    }
    try { await navigateAndWait(startUrl, 60); } catch {}
    const active = bugs.filter((b) => !b.known);
    const errors = active.filter((b) => b.severity === 'error').length;
    const warnings = active.length - errors;
    const passed = errors === 0 && !(flags.strict && warnings > 0);
    let corpusPaths = [];
    if (flags.corpus) {
      const cdir = typeof flags.corpus === 'string' ? path.resolve(REPO, flags.corpus) : path.join(STATE_DIR, 'corpus');
      ensureDir(cdir);
      for (const b of bugs.slice(0, 25)) {
        const cf = path.join(cdir, 'bug-' + seed + '-' + String(b.id).padStart(2, '0') + '-' + b.kind.replace(/[^\w.-]+/g, '_') + '.json');
        fs.writeFileSync(cf, JSON.stringify({ name: 'corpus-' + seed + '-bug-' + b.id, url: startPath, steps: b.reproSteps }, null, 2) + '\n');
        corpusPaths.push(path.relative(REPO, cf));
      }
      if (actions.length) {
        const cf = path.join(cdir, 'fuzz-' + seed + '-actions.json');
        fs.writeFileSync(cf, JSON.stringify({ name: 'corpus-' + seed, url: startPath, steps: reproFromActions(actions) }, null, 2) + '\n');
        corpusPaths.push(path.relative(REPO, cf));
      }
    }
    const report = {
      kind: 'fuzz', name: 'bugtest-fuzz-' + seed, seed, steps: actions.length, stepsLimit,
      passed, errors, warnings, bugs, actions, corpus: corpusPaths.length ? corpusPaths : undefined,
      viewports: flags.viewports || undefined, themes: flags.themes || undefined,
      coverage: coverageOn ? { bytesGained: coverageGain, totalCoveredBytes: coveredTotal } : undefined,
      startedUrl: startUrl, startedPath: startPath, finishedAt: new Date().toISOString(),
    };
    const lines = [`Bugtest fuzz — ${passed ? 'PASS' : 'FAIL'} (seed ${seed}, ${actions.length} steps, ${errors} errors, ${warnings} warnings${bugs.length - active.length ? ', ' + (bugs.length - active.length) + ' known' : ''}${coverageOn ? ', coverage +' + coverageGain + 'B' : ''})`];
    for (const b of bugs.slice(0, 40)) lines.push(`  ${b.known ? '·' : (b.severity === 'error' ? '✗' : '!')}${b.known ? ' [known]' : ''} #${b.id} [${b.kind}] step ${b.step}: ${b.message}` + (b.screenshot ? ' [' + b.screenshot + ']' : ''));
    if (bugs.length > 40) lines.push(`  … ${bugs.length - 40} more in report`);
    if (corpusPaths.length) lines.push('Corpus saved: ' + corpusPaths.length + ' file(s)');
    const saved = storeBugReport('bugtest-fuzz-' + seed, report, lines);
    report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath; report.htmlPath = saved.htmlPath;
    lines.push('Report: ' + report.reportPath);
    return { text: lines.join('\n'), data: report };
  }

  async function collectAxIssues() {
    const found = [];
    try {
      await state.cdp.send('Accessibility.enable');
      const tree = await state.cdp.send('Accessibility.getFullAXTree');
      const roleNames = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'combobox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'slider', 'spinbutton']);
      for (const n of (tree.nodes || [])) {
        if (n.ignored) continue;
        const role = (n.role && n.role.value) || '';
        const name = String((n.name && n.name.value) || '').trim();
        if (roleNames.has(role) && !name) {
          found.push({
            id: 'ax-empty-name', impact: 'serious', help: 'Interactive control has no accessible name in the accessibility tree',
            description: 'AX role ' + role + ' has empty name', nodes: 1,
            targets: [{ target: role, html: '', failureSummary: 'role=' + role + ' backendDOMNodeId=' + (n.backendDOMNodeId || '') }], source: 'ax',
          });
        } else if (role === 'image' && !name) {
          found.push({
            id: 'ax-image-name', impact: 'moderate', help: 'Image has no accessible name/alt in the accessibility tree',
            description: 'AX image has empty name', nodes: 1,
            targets: [{ target: 'image', html: '', failureSummary: 'backendDOMNodeId=' + (n.backendDOMNodeId || '') }], source: 'ax',
          });
        }
      }
    } catch {}
    const grouped = new Map();
    for (const i of found) {
      const k = i.id + '|' + i.help;
      const g = grouped.get(k);
      if (g) { g.nodes++; if (g.targets.length < 8) g.targets.push(i.targets[0]); }
      else grouped.set(k, i);
    }
    return Array.from(grouped.values());
  }

  function shortUrl(u) {
    try {
      const x = new URL(u);
      const p = x.pathname.split('/').filter(Boolean);
      return p.length ? p.slice(-2).join('/') + x.search : x.href;
    } catch { return trunc(String(u), 80); }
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
      lines.push('emulation: scheme=' + (state.scheme || 'auto') + ' offline=' + state.offline + ' throttle=' + (state.throttle || 'off') + (state.blocked.length ? ' blocked=' + state.blocked.length : ''));
      if (state.recorder) lines.push('recording: ' + state.recorder.steps.length + ' steps -> ' + state.recorder.path);
      return { text: lines.join('\n'), data: { ...data, scheme: state.scheme || 'auto', offline: state.offline, throttle: state.throttle || 'off', blocked: state.blocked, recording: state.recorder ? { path: state.recorder.path, steps: state.recorder.steps.length } : null } };
    },
    async snapshot(args, flags) {
      const snap = await snapshot(snapshotOptions(flags));
      let txt = formatSnapshotText(snap);
      const iss = runtimeIssueSummary();
      if (iss.total) txt += '\nRuntime issues: ' + iss.errors + ' errors, ' + iss.warnings + ' warnings (run "errors")';
      return { text: txt, data: { ...snap, runtimeIssues: iss } };
    },
    async find(args, flags) {
      if (!args.length) throw new Error('find: pass text to search for');
      const q = args.join(' ');
      const snap = await snapshot(snapshotOptions(flags, { limit: flags.limit || 50, filter: q }));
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
        snapData = await snapshot(snapshotOptions({ ...flags, filter: '' }));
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
    async 'wait-idle'(args, flags) {
      const timeout = Number(flags.timeout) || 5000;
      const idle = Number(flags.idle) || 300;
      const t0 = Date.now();
      const ok = await waitNetworkIdle(timeout, idle);
      const ms = Date.now() - t0;
      if (!ok) return { text: `wait-idle: still busy after ${ms}ms (pending requests: ${state.requests.size})`, data: { idle: false, ms, pending: state.requests.size } };
      return { text: `idle after ${ms}ms`, data: { idle: true, ms } };
    },
    async focus(args, flags) {
      if (!args.length) throw new Error('focus: pass ref/selector/text');
      const info = await callPage(pageFocusOnly, args[0], Number(flags.nth) || 0);
      return { text: `focus: ${info.focused ? 'ok' : 'not focused'} ${info.tag}${info.id ? ' #' + info.id : ''} (active=${info.active})`, data: info };
    },
    async storage(args, flags) {
      const sub = args[0] || 'dump';
      const isSession = !!flags.session;
      if (sub === 'dump') {
        const data = await callPage(pageStorageOp, 'dump', '', '', false);
        const lines = ['localStorage:'];
        const keys = Object.keys(data.local || {});
        if (!keys.length) lines.push('  (empty)');
        for (const k of keys) lines.push('  ' + k + ' = ' + trunc(String(data.local[k]), 300));
        lines.push('sessionStorage:');
        const sk = Object.keys(data.session || {});
        if (!sk.length) lines.push('  (empty)');
        for (const k of sk) lines.push('  ' + k + ' = ' + trunc(String(data.session[k]), 300));
        lines.push('cookies: ' + (data.cookies || '(none)'));
        return { text: lines.join('\n'), data };
      }
      if (sub === 'get') {
        if (!args[1]) throw new Error('storage get: pass key');
        const r = await callPage(pageStorageOp, 'get', args[1], '', isSession);
        return { text: args[1] + ' = ' + (r.value === null ? '(not set)' : r.value), data: r };
      }
      if (sub === 'set') {
        if (args.length < 3) throw new Error('storage set: pass key value');
        const r = await callPage(pageStorageOp, 'set', args[1], args.slice(2).join(' '), isSession);
        return { text: 'set ' + args[1] + ' = ' + trunc(String(r.value), 200), data: r };
      }
      if (sub === 'remove') {
        if (!args[1]) throw new Error('storage remove: pass key');
        const r = await callPage(pageStorageOp, 'remove', args[1], '', isSession);
        return { text: 'removed ' + args[1], data: r };
      }
      if (sub === 'clear') {
        if (args[1] === 'all') await callPage(pageStorageOp, 'clear', '', '', false);
        const r = await callPage(pageStorageOp, 'clear', '', '', isSession || args[1] === 'session');
        if (args[1] === 'all') await callPage(pageStorageOp, 'clear', '', '', true);
        return { text: 'cleared ' + (args[1] === 'all' ? 'localStorage+sessionStorage' : (isSession ? 'sessionStorage' : 'localStorage')), data: r };
      }
      throw new Error('storage: use dump | get <key> | set <key> <value> | remove <key> | clear [session|all] [--session]');
    },
    async cookies(args, flags) {
      await ensureConnected();
      const sub = args[0] || 'dump';
      const page = await getPageState();
      const url = page.url;
      if (sub === 'dump') {
        const r = await state.cdp.send('Network.getCookies', { urls: [url] }).catch(() => ({ cookies: [] }));
        const list = r.cookies || [];
        const lines = ['cookies: ' + list.length];
        for (const c of list) lines.push('  ' + c.name + '=' + trunc(String(c.value), 80) + ' domain=' + c.domain + ' path=' + c.path + (c.secure ? ' Secure' : '') + (c.httpOnly ? ' HttpOnly' : '') + ' SameSite=' + (c.sameSite || 'unspecified') + (c.session ? ' session' : ''));
        return { text: lines.join('\n'), data: list };
      }
      if (sub === 'clear') {
        let origin;
        try { origin = new URL(url).origin; } catch { throw new Error('cookies clear: current page has no URL'); }
        await state.cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'cookies' });
        return { text: 'cookies cleared for ' + origin, data: { origin } };
      }
      if (sub === 'set') {
        if (args.length < 3) throw new Error('cookies set: pass name value');
        const params = { name: args[1], value: args.slice(2).join(' '), url: flags.url || url };
        if (flags.domain) params.domain = flags.domain;
        if (flags.path) params.path = flags.path;
        if (flags.secure) params.secure = true;
        if (flags['http-only']) params.httpOnly = true;
        if (flags['same-site']) params.sameSite = flags['same-site'];
        let ok = true;
        try { await state.cdp.send('Network.setCookie', params); } catch (e) { throw new Error('cookies set failed: ' + e.message); }
        return { text: 'cookie set: ' + args[1] + '=' + trunc(args.slice(2).join(' '), 80), data: { ok, name: args[1] } };
      }
      throw new Error('cookies: use dump | clear | set <name> <value> [--url URL --domain D --path P --secure --http-only --same-site Lax]');
    },
    async pwa(args, flags) {
      await ensureConnected();
      const sub = args[0] || 'dump';
      if (sub === 'dump' || sub === 'list') {
        const info = await callPage(pagePwaInfo, 'dump');
        const lines = ['PWA: ' + info.url + ' onLine=' + info.onLine,
          'Service workers: ' + ((info.serviceWorkers || []).length || 0)];
        for (const sw of (info.serviceWorkers || [])) lines.push('  scope=' + sw.scope + ' active=' + (sw.active || '-') + (sw.waiting ? ' waiting=' + sw.waiting : '') + (sw.installing ? ' installing=' + sw.installing : ''));
        lines.push('Caches: ' + ((info.caches || []).length || 0));
        for (const c of (info.caches || [])) lines.push('  ' + c.name + ' entries=' + c.entries + (c.urls && c.urls.length ? ' e.g. ' + c.urls.slice(0, 3).map(shortUrl).join(', ') : ''));
        lines.push('IndexedDB: ' + ((info.indexedDB || []).map((d) => d.name + (d.version ? '@' + d.version : '')).join(', ') || '(none)'));
        lines.push('localStorage keys: ' + ((info.localKeys || []).length) + '  sessionStorage keys: ' + ((info.sessionKeys || []).length));
        return { text: lines.join('\n'), data: info };
      }
      if (sub === 'clear-caches') {
        const r = await callPage(pagePwaInfo, 'clear-caches');
        return { text: 'PWA caches cleared: ' + r.cleared, data: r };
      }
      if (sub === 'unregister' || sub === 'unregister-sw') {
        const r = await callPage(pagePwaInfo, 'unregister-sw');
        return { text: 'Service workers unregistered: ' + r.unregistered, data: r };
      }
      if (sub === 'offline-reload') {
        const timeout = Number(flags.timeout) || 6000;
        const before = await getPageState();
        state.offline = true;
        await applyNetwork();
        let err = '';
        try { await state.cdp.send('Page.reload', { ignoreCache: false }); } catch (e) { err = e.message; }
        const deadline = Date.now() + timeout;
        let after = null;
        while (Date.now() < deadline) {
          await sleep(150);
          try {
            const r = await evaluate('({url:location.href,title:document.title,ready:document.readyState,text:(document.body?document.body.innerText:"").slice(0,300),onLine:navigator.onLine})', { timeout: 1000 });
            if (r && r.ready) { after = r; if (r.ready === 'complete') break; }
          } catch (e) { err = e.message; }
        }
        if (!flags['keep-offline']) { state.offline = false; try { await applyNetwork(); } catch {} }
        const ok = !!(after && after.ready === 'complete' && !/ERR_|This site can|Нет доступа|Не удается получить доступ/i.test(after.title || ''));
        const lines = ['Offline reload: ' + before.url, '  loaded=' + ok + (after ? ' title=' + JSON.stringify(after.title) + ' text=' + JSON.stringify(trunc(after.text || '', 120)) : ' (no page state' + (err ? ': ' + err : '') + ')')];
        return { text: lines.join('\n'), data: { pass: ok, before: before.url, after, error: err || undefined, offlineRestored: !flags['keep-offline'] } };
      }
      throw new Error('pwa: use dump | clear-caches | unregister | offline-reload [--keep-offline]');
    },
    async appstate(args, flags) {
      await ensureConnected();
      const dir = path.join(STATE_DIR, 'states');
      const sub = args[0] || '';
      const loadState = (nameOrFile) => {
        if (nameOrFile === 'current') return null;
        let p = path.resolve(REPO, nameOrFile);
        if (!fs.existsSync(p)) p = path.join(dir, String(nameOrFile).replace(/[^\w.-]+/g, '_') + '.json');
        try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { throw new Error('cannot read state ' + p + ': ' + e.message); }
      };
      if (sub === 'save') {
        const name = args[1] || ('state-' + stamp());
        const dump = await callPage(pageStorageOp, 'dump', '', '', false);
        const page = await getPageState();
        const obj = { name, url: page.url, savedAt: new Date().toISOString(), local: dump.local || {}, session: dump.session || {} };
        ensureDir(dir);
        const p = path.join(dir, name.replace(/[^\w.-]+/g, '_') + '.json');
        fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
        return { text: 'state saved: ' + name + ' (' + Object.keys(obj.local).length + ' local, ' + Object.keys(obj.session).length + ' session) -> ' + path.relative(REPO, p), data: { path: path.relative(REPO, p), local: Object.keys(obj.local).length, session: Object.keys(obj.session).length } };
      }
      if (sub === 'restore') {
        if (!args[1]) throw new Error('appstate restore: pass saved state name');
        const obj = loadState(args[1]);
        const r = await callPage(pageRestoreStorage, { local: obj.local || {}, session: obj.session || {} });
        if (flags.reload) { await navigateAndWait(obj.url || (await getPageState()).url, 120); }
        return { text: 'state restored: ' + args[1] + ' (' + r.local + ' local, ' + r.session + ' session)' + (flags.reload ? ' + reloaded' : ''), data: { restored: r, name: args[1] } };
      }
      if (sub === 'diff') {
        if (args.length < 3) throw new Error('appstate diff: pass <stateA|current> <stateB|current>');
        const curDump = await callPage(pageStorageOp, 'dump', '', '', false);
        const current = { local: curDump.local || {}, session: curDump.session || {} };
        const a = args[1] === 'current' ? current : loadState(args[1]);
        const b = args[2] === 'current' ? current : loadState(args[2]);
        const diffStore = (x, y) => {
          const keys = new Set([...Object.keys(x || {}), ...Object.keys(y || {})]);
          const out = { added: [], removed: [], changed: [] };
          for (const k of Array.from(keys).sort()) {
            if (!(k in (x || {}))) out.added.push({ key: k, value: y[k] });
            else if (!(k in (y || {}))) out.removed.push({ key: k, value: x[k] });
            else if (String(x[k]) !== String(y[k])) out.changed.push({ key: k, before: x[k], after: y[k] });
          }
          return out;
        };
        const local = diffStore(a.local, b.local), session = diffStore(a.session, b.session);
        const lines = ['State diff: ' + args[1] + ' -> ' + args[2]];
        for (const [nm, d] of [['localStorage', local], ['sessionStorage', session]]) {
          lines.push(nm + ': +' + d.added.length + ' -' + d.removed.length + ' ~' + d.changed.length);
          for (const x of d.added) lines.push('  + ' + x.key + ' = ' + trunc(String(x.value), 120));
          for (const x of d.removed) lines.push('  - ' + x.key + ' (was ' + trunc(String(x.value), 120) + ')');
          for (const x of d.changed) lines.push('  ~ ' + x.key + ': ' + trunc(String(x.before), 80) + ' -> ' + trunc(String(x.after), 80));
        }
        return { text: lines.join('\n'), data: { local, session } };
      }
      throw new Error('appstate: use save [name] | restore <name> [--reload] | diff <a|current> <b|current>');
    },
    async scheme(args) {
      const v = (args[0] || '').toLowerCase();
      if (!['dark', 'light', 'auto', ''].includes(v)) throw new Error('scheme: pass dark|light|auto');
      const value = v === 'auto' || v === '' ? '' : v;
      await applyScheme(value);
      return { text: 'color scheme: ' + (value || 'auto') + ' (prefers-color-scheme emulation)', data: { scheme: value || 'auto' } };
    },
    async media(args) {
      if (!args.length) {
        const feats = Object.entries(state.mediaFeatures || {});
        return { text: 'media features: ' + (feats.length ? feats.map(([k, v]) => k + '=' + v).join(', ') : '(none)'), data: { features: state.mediaFeatures || {} } };
      }
      if (args.length < 2) throw new Error('media: pass <feature> <value|off> (e.g. prefers-reduced-motion reduce, forced-colors active, prefers-contrast more)');
      const name = args[0], value = args[1];
      if (['off', 'none', 'default', ''].includes(String(value).toLowerCase())) delete state.mediaFeatures[name];
      else state.mediaFeatures[name] = value;
      await applyMediaFeatures();
      return { text: 'media: ' + name + '=' + (state.mediaFeatures[name] || 'off'), data: { features: state.mediaFeatures } };
    },
    async vision(args) {
      const allowed = ['none', 'off', 'blurredVision', 'reducedContrast', 'achromatopsia', 'deuteranopia', 'protanopia', 'tritanopia'];
      let v = args[0] || 'none';
      if (v === 'off') v = 'none';
      if (!allowed.includes(v)) throw new Error('vision: pass off|blurredVision|reducedContrast|achromatopsia|deuteranopia|protanopia|tritanopia');
      await state.cdp.send('Emulation.setEmulatedVisionDeficiency', { type: v });
      state.vision = v;
      return { text: 'vision deficiency emulation: ' + v, data: { vision: v } };
    },
    async zoom(args) {
      if (!args.length) throw new Error('zoom: pass <percent> (e.g. 200) or reset');
      if (String(args[0]) === 'reset') {
        state.zoomBase = null;
        if (cfg.mode === 'browser') await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: cfg.width, height: cfg.height, deviceScaleFactor: cfg.scale, mobile: !!cfg.mobile });
        else await state.cdp.send('Emulation.clearDeviceMetricsOverride');
        return { text: 'zoom reset', data: { percent: 100 } };
      }
      const pct = Number(args[0]);
      if (!isFinite(pct) || pct < 25 || pct > 500) throw new Error('zoom: percent must be 25..500');
      let base;
      if (cfg.mode === 'browser') base = { w: cfg.width, h: cfg.height, scale: cfg.scale, mobile: cfg.mobile };
      else {
        const pg = await getPageState();
        base = { w: (pg.viewport && pg.viewport.w) || 412, h: (pg.viewport && pg.viewport.h) || 915, scale: 1, mobile: true };
      }
      state.zoomBase = base;
      const w = Math.max(120, Math.round(base.w * 100 / pct));
      const h = Math.max(120, Math.round(base.h * 100 / pct));
      await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: base.scale || 1, mobile: !!base.mobile });
      return { text: `zoom ${pct}% -> CSS viewport ${w}x${h} (base ${base.w}x${base.h})`, data: { percent: pct, width: w, height: h, baseWidth: base.w, baseHeight: base.h } };
    },
    async offline(args) {
      const v = String(args[0] ?? '').toLowerCase();
      if (!['on', 'off', 'true', 'false', '1', '0'].includes(v)) throw new Error('offline: pass on|off');
      state.offline = v === 'on' || v === 'true' || v === '1';
      await applyNetwork();
      return { text: 'offline: ' + state.offline, data: { offline: state.offline } };
    },
    async throttle(args) {
      const v = String(args[0] || 'off').toLowerCase();
      if (v === 'off' || v === 'none' || v === '0') state.throttle = null;
      else if (['slow', '3g', '4g'].includes(v)) state.throttle = v;
      else throw new Error('throttle: pass off|slow|3g|4g');
      await applyNetwork();
      return { text: 'throttle: ' + (state.throttle || 'off'), data: { throttle: state.throttle || 'off' } };
    },
    async block(args, flags) {
      if (flags.clear) state.blocked = [];
      else if (args.length) state.blocked = Array.from(new Set([...(state.blocked || []), ...args]));
      else if (!state.blocked.length) return { text: 'blocked: (none)', data: { blocked: [] } };
      await applyNetwork();
      const txt = state.blocked.length ? 'blocked URLs:\n  ' + state.blocked.join('\n  ') : 'blocked URLs: (none)';
      return { text: txt, data: { blocked: state.blocked } };
    },
    async targets() {
      await ensureConnected();
      const list = await httpJson(state.cdpBase + '/json/list', {}, 3000);
      const pages = (Array.isArray(list) ? list : []).filter((t) => t.type === 'page');
      const cur = state.target && state.target.id;
      const lines = ['targets:'];
      for (const t of pages) lines.push((t.id === cur ? '* ' : '  ') + t.id + ' ' + t.url + (t.title ? ' "' + t.title + '"' : ''));
      return { text: lines.join('\n'), data: pages.map((t) => ({ id: t.id, url: t.url, title: t.title, current: t.id === cur })) };
    },
    async use(args) {
      if (!args.length) throw new Error('use: pass target id (from targets) or URL/title substring');
      await ensureConnected();
      const list = await httpJson(state.cdpBase + '/json/list', {}, 3000);
      const pages = (Array.isArray(list) ? list : []).filter((t) => t.type === 'page');
      const arg = args.join(' ');
      const t = pages.find((x) => x.id === arg) || pages.find((x) => (x.url || '').includes(arg) || (x.title || '').includes(arg));
      if (!t) throw new Error('target not found: ' + arg + ' (run targets)');
      if (state.target && t.id === state.target.id) {
        const page = await getPageState();
        return { text: 'already on target ' + t.id + ' ' + page.url, data: page };
      }
      state.reconnecting = true;
      const old = state.cdp;
      state.connected = false;
      state.cdp = null;
      try { if (old) old.close(); } catch {}
      state.target = null;
      await connectCdp(t.id);
      state.reconnecting = false;
      await settle(150);
      const page = await getPageState();
      return { text: 'switched to target ' + t.id + ': ' + page.url + ' "' + (page.title || '') + '"', data: page };
    },
    async mark() {
      state.lastMark = state.issues.length;
      return { text: 'mark: ' + state.lastMark, data: { mark: state.lastMark } };
    },
    async record(args) {
      const sub = args[0] || '';
      if (sub === 'on') {
        const file = path.resolve(REPO, args[1] || path.join('.aidebug', 'recorded-' + stamp() + '.json'));
        const page = await getPageState();
        const startUrl = page.url ? relativeToCurrent(page.url, currentBase() || page.url) : '';
        state.recorder = { path: file, name: path.basename(file, '.json'), startUrl, steps: [] };
        return { text: 'recording to ' + file + ' (run actions/expects, then "record off")', data: { path: file, steps: 0 } };
      }
      if (sub === 'off') {
        if (!state.recorder) throw new Error('record is not active');
        const rec = state.recorder;
        state.recorder = null;
        ensureDir(path.dirname(rec.path));
        const doc = { name: rec.name, steps: rec.steps };
        if (rec.startUrl && !/^[a-z]+:/i.test(rec.startUrl) && rec.startUrl !== 'about:blank') doc.url = rec.startUrl;
        fs.writeFileSync(rec.path, JSON.stringify(doc, null, 2) + '\n');
        return { text: 'recorded ' + rec.steps.length + ' steps -> ' + rec.path, data: { path: rec.path, steps: rec.steps.length } };
      }
      if (state.recorder) return { text: 'recording ' + state.recorder.steps.length + ' steps -> ' + state.recorder.path, data: state.recorder };
      return { text: 'not recording (use "record on <path>")', data: null };
    },
    async run(args, flags) {
      if (!args.length) throw new Error('run: pass scenario JSON file');
      const file = path.resolve(REPO, args[0]);
      let doc;
      try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('cannot read scenario ' + file + ': ' + e.message); }
      const name = flags.name || (Array.isArray(doc) ? path.basename(file, '.json') : (doc.name || path.basename(file, '.json')));
      return runScenario(name, doc, flags, path.relative(REPO, file));
    },
    async 'expect-visible'(args, flags) {
      if (!args.length) throw new Error('expect-visible: pass ref/selector/text');
      try {
        const info = await callPage(pageExpectInfo, args[0], Number(flags.nth) || 0);
        return { text: `ok: visible ${info.tag}${info.id ? ' #' + info.id : ''} ${JSON.stringify(trunc(info.text || info.value, 80))}`, data: { pass: true, target: args[0], info } };
      } catch (e) {
        throw new Error('expect-visible failed for ' + args[0] + ': ' + e.message);
      }
    },
    async 'expect-hidden'(args, flags) {
      if (!args.length) throw new Error('expect-hidden: pass ref/selector/text');
      const exists = await callPage(pageExists, args[0], Number(flags.nth) || 0);
      if (exists) throw new Error('expect-hidden failed: target is visible: ' + args[0]);
      return { text: 'ok: hidden ' + args[0], data: { pass: true, target: args[0] } };
    },
    async 'expect-text'(args, flags) {
      const spec = parseExpected(args, flags, 'contains');
      let info;
      try { info = await callPage(pageExpectInfo, spec.target, Number(flags.nth) || 0); }
      catch (e) { throw new Error('expect-text failed: target not found: ' + spec.target + ' (' + e.message + ')'); }
      if (!matchExpected(info.text, spec)) {
        throw new Error('expect-text failed for ' + spec.target + ': expected ' + spec.mode + ' ' + JSON.stringify(spec.expected) + ', got ' + JSON.stringify(trunc(info.text, 240)));
      }
      return { text: 'ok: text ' + spec.mode + ' ' + JSON.stringify(spec.expected) + ' in ' + spec.target, data: { pass: true, target: spec.target, actual: info.text, expected: spec.expected, mode: spec.mode } };
    },
    async 'expect-value'(args, flags) {
      const spec = parseExpected(args, flags, 'equals');
      let info;
      try { info = await callPage(pageExpectInfo, spec.target, Number(flags.nth) || 0); }
      catch (e) { throw new Error('expect-value failed: target not found: ' + spec.target + ' (' + e.message + ')'); }
      if (!matchExpected(info.value, spec)) {
        throw new Error('expect-value failed for ' + spec.target + ': expected ' + spec.mode + ' ' + JSON.stringify(spec.expected) + ', got ' + JSON.stringify(trunc(info.value, 240)));
      }
      return { text: 'ok: value ' + spec.mode + ' ' + JSON.stringify(spec.expected), data: { pass: true, target: spec.target, actual: info.value, expected: spec.expected, mode: spec.mode } };
    },
    async 'expect-checked'(args, flags) {
      if (!args.length) throw new Error('expect-checked: pass ref/selector/text');
      let info;
      try { info = await callPage(pageExpectInfo, args[0], Number(flags.nth) || 0); } catch (e) { throw new Error('expect-checked failed: target not found: ' + args[0] + ' (' + e.message + ')'); }
      if (!info.checked) throw new Error('expect-checked failed: not checked: ' + args[0]);
      return { text: 'ok: checked ' + args[0], data: { pass: true, target: args[0], checked: true } };
    },
    async 'expect-unchecked'(args, flags) {
      if (!args.length) throw new Error('expect-unchecked: pass ref/selector/text');
      let info;
      try { info = await callPage(pageExpectInfo, args[0], Number(flags.nth) || 0); } catch (e) { throw new Error('expect-unchecked failed: target not found: ' + args[0] + ' (' + e.message + ')'); }
      if (info.checked) throw new Error('expect-unchecked failed: element is checked: ' + args[0]);
      return { text: 'ok: unchecked ' + args[0], data: { pass: true, target: args[0], checked: false } };
    },
    async 'expect-url'(args, flags) {
      let expected, mode = 'contains';
      if (args.length >= 2) expected = args[1];
      if (expected === undefined) {
        if (typeof flags.equals === 'string') { expected = flags.equals; mode = 'equals'; }
        else if (typeof flags.contains === 'string') { expected = flags.contains; mode = 'contains'; }
        else if (typeof flags.regex === 'string') { expected = flags.regex; mode = 'regex'; }
        else if (args[0] !== undefined) expected = args[0];
      }
      if (expected === undefined) throw new Error('expect-url: pass URL or substring');
      if (flags.exact || flags.equals === true) mode = 'equals';
      if (flags.regex === true) mode = 'regex';
      const page = await getPageState();
      const actual = page.url || '';
      const spec = { expected: String(expected), mode };
      if (!matchExpected(actual, spec)) throw new Error('expect-url failed: expected ' + mode + ' ' + JSON.stringify(spec.expected) + ', got ' + JSON.stringify(actual));
      return { text: 'ok: url ' + mode + ' ' + JSON.stringify(spec.expected), data: { pass: true, actual, expected: spec.expected, mode } };
    },
    async 'expect-count'(args, flags) {
      if (args.length < 2 && typeof flags.equals !== 'string') throw new Error('expect-count: pass <selector> <n>');
      const sel = args[0];
      const expected = Number(args[1] !== undefined ? args[1] : flags.equals);
      const actual = await evaluate('document.querySelectorAll(' + JSON.stringify(sel) + ').length');
      if (!isFinite(expected) || actual !== expected) throw new Error('expect-count failed for ' + sel + ': expected ' + expected + ', got ' + actual);
      return { text: 'ok: count ' + actual + ' for ' + sel, data: { pass: true, selector: sel, actual, expected } };
    },
    async 'expect-no-errors'(args, flags) {
      const errs = state.issues.filter((i) => i.level === 'error');
      const warns = state.issues.filter((i) => i.level === 'warn');
      if (errs.length || (flags.strict && warns.length)) {
        const show = (flags.strict ? state.issues : errs).slice(-5).map(issueLine).join('\n  ');
        throw new Error('expect-no-errors failed: ' + errs.length + ' errors, ' + warns.length + ' warnings' + (show ? '\n  ' + show : ''));
      }
      return { text: 'ok: no errors' + (warns.length ? ' (' + warns.length + ' warnings)' : ''), data: { pass: true, errors: 0, warnings: warns.length } };
    },
    async logcat(args, flags) {
      if (!cfg.adb) throw new Error('logcat is only available in android sessions');
      return adbLogcatText(flags);
    },
    async 'change-mark'() {
      await ensureConnected();
      state.changeMark = await callPage(pageSignature);
      return { text: `change mark: ${state.changeMark.hash} ${state.changeMark.url}`, data: state.changeMark };
    },
    async 'expect-change'() {
      if (!state.changeMark) throw new Error('expect-change: no change-mark (run "change-mark" before the action)');
      const cur = await callPage(pageSignature);
      const changed = cur.hash !== state.changeMark.hash || cur.url !== state.changeMark.url;
      if (!changed) throw new Error('expect-change failed: no observable change (DOM/inputs/URL/storage unchanged), hash=' + cur.hash);
      return { text: 'ok: state changed (' + state.changeMark.hash + ' -> ' + cur.hash + (cur.url !== state.changeMark.url ? ', url changed' : '') + ')', data: { pass: true, before: state.changeMark, after: cur } };
    },
    async 'expect-stable'() {
      if (!state.changeMark) throw new Error('expect-stable: no change-mark (run "change-mark" before the action)');
      const cur = await callPage(pageSignature);
      const changed = cur.hash !== state.changeMark.hash || cur.url !== state.changeMark.url;
      if (changed) throw new Error('expect-stable failed: state changed (' + state.changeMark.hash + ' -> ' + cur.hash + (cur.url !== state.changeMark.url ? ', url ' + state.changeMark.url + ' -> ' + cur.url : '') + ')');
      return { text: 'ok: state stable (' + cur.hash + ')', data: { pass: true, before: state.changeMark, after: cur } };
    },
    async 'expect-storage'(args, flags) {
      if (!args.length) throw new Error('expect-storage: pass <key> [expected value]');
      const key = args[0];
      let expected;
      if (args.length >= 2) expected = args[1];
      if (expected === undefined) {
        if (typeof flags.equals === 'string') expected = flags.equals;
        else if (typeof flags.contains === 'string') expected = flags.contains;
        else if (typeof flags.regex === 'string') expected = flags.regex;
      }
      const r = await callPage(pageStorageOp, 'get', key, '', !!flags.session);
      const actual = r.value;
      if (expected === undefined) {
        if (actual === null) throw new Error('expect-storage failed: key ' + key + ' is not set in ' + (flags.session ? 'sessionStorage' : 'localStorage'));
        return { text: 'ok: storage key exists: ' + key + ' = ' + JSON.stringify(trunc(String(actual), 160)), data: { pass: true, key, actual } };
      }
      let mode = 'equals';
      if (args.length >= 2) {
        if (flags.contains === true || typeof flags.contains === 'string') mode = 'contains';
        else if (flags.regex === true || typeof flags.regex === 'string') mode = 'regex';
        else if (flags.exact === true || typeof flags.equals === 'string') mode = 'equals';
      } else if (typeof flags.contains === 'string') mode = 'contains';
      else if (typeof flags.regex === 'string') mode = 'regex';
      const spec = { expected: String(expected), mode };
      if (actual === null || !matchExpected(String(actual), spec)) {
        throw new Error('expect-storage failed for ' + key + ': expected ' + mode + ' ' + JSON.stringify(spec.expected) + ', got ' + JSON.stringify(actual === null ? null : trunc(String(actual), 240)));
      }
      return { text: 'ok: storage ' + key + ' ' + mode + ' ' + JSON.stringify(spec.expected), data: { pass: true, key, actual, expected: spec.expected, mode } };
    },
    async 'expect-attr'(args, flags) {
      if (args.length < 2) throw new Error('expect-attr: pass <target> <attr> [value]');
      const target = args[0], attr = args[1];
      let expected;
      if (args.length >= 3) expected = args[2];
      if (expected === undefined) {
        if (typeof flags.equals === 'string') expected = flags.equals;
        else if (typeof flags.contains === 'string') expected = flags.contains;
        else if (typeof flags.regex === 'string') expected = flags.regex;
      }
      let info;
      try { info = await callPage(pageAttrInfo, target, Number(flags.nth) || 0, attr); }
      catch (e) { throw new Error('expect-attr failed: target not found: ' + target + ' (' + e.message + ')'); }
      const actual = info.value;
      if (expected === undefined) {
        if (actual === null) throw new Error('expect-attr failed: ' + target + ' has no attribute ' + attr);
        return { text: 'ok: attr ' + attr + ' = ' + JSON.stringify(actual), data: { pass: true, target, attr, actual } };
      }
      let mode = 'equals';
      if (args.length >= 3) {
        if (flags.contains === true || typeof flags.contains === 'string') mode = 'contains';
        else if (flags.regex === true || typeof flags.regex === 'string') mode = 'regex';
      } else if (typeof flags.contains === 'string') mode = 'contains';
      else if (typeof flags.regex === 'string') mode = 'regex';
      const spec = { expected: String(expected), mode };
      if (actual === null || !matchExpected(String(actual), spec)) {
        throw new Error('expect-attr failed for ' + target + ' [' + attr + ']: expected ' + mode + ' ' + JSON.stringify(spec.expected) + ', got ' + JSON.stringify(actual));
      }
      return { text: 'ok: attr ' + attr + ' ' + mode + ' ' + JSON.stringify(spec.expected), data: { pass: true, target, attr, actual, expected: spec.expected, mode } };
    },
    async 'expect-eventually'(args, flags) {
      if (!args.length) throw new Error('expect-eventually: pass an expect-* command and its arguments');
      const sub = String(args[0]);
      if (!sub.startsWith('expect-') || sub === 'expect-eventually') throw new Error('expect-eventually: first argument must be an expect-* command');
      const fn = handlers[sub];
      if (!fn) throw new Error('expect-eventually: unknown command ' + sub);
      const timeout = Number(flags.timeout) || 5000;
      const interval = Number(flags.interval) || 100;
      const deadline = Date.now() + timeout;
      const subflags = { ...flags };
      delete subflags.timeout; delete subflags.interval;
      let lastErr;
      while (true) {
        try {
          const res = await fn(args.slice(1), subflags);
          return { text: 'ok (eventually): ' + (res && res.text ? res.text : sub), data: { pass: true, command: sub, result: res && res.data } };
        } catch (e) { lastErr = e; }
        if (Date.now() >= deadline) throw new Error('expect-eventually timeout (' + timeout + 'ms): ' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)));
        await sleep(Math.min(interval, Math.max(0, deadline - Date.now())));
      }
    },
    async inspect(args, flags) {
      if (!args.length) throw new Error('inspect: pass ref/selector/text');
      await ensureConnected();
      const info = await callPage(pageInspect, args[0], Number(flags.nth) || 0);
      let listeners = [];
      try {
        const expr = `(() => { const pageResolve = ${pageResolve.toString()}; return pageResolve(${JSON.stringify(args[0])}, ${Number(flags.nth) || 0}); })()`;
        const res = await rawEvaluate(expr, { returnByValue: false });
        const objectId = res.result && res.result.objectId;
        if (objectId) {
          const lr = await state.cdp.send('DOMDebugger.getEventListeners', { objectId });
          const counts = {};
          for (const l of (lr.listeners || [])) counts[l.type] = (counts[l.type] || 0) + 1;
          listeners = Object.entries(counts).map(([type, count]) => ({ type, count }));
        }
      } catch {}
      const lines = ['inspect: <' + info.tag + '>' + (info.id ? '#' + info.id : '') + (info.classes.length ? '.' + info.classes.slice(0, 3).join('.') : '') + ' ' + JSON.stringify(info.name)];
      lines.push('  locator: ' + info.locator.selector + ' (matches=' + info.locator.matches + ')');
      lines.push('  rect: ' + info.rect.w + 'x' + info.rect.h + ' at ' + info.rect.x + ',' + info.rect.y + (info.inViewport ? '' : ' (offscreen)') + ' doc=' + info.rect.docX + ',' + info.rect.docY);
      lines.push('  state: hidden=' + info.hidden + (info.hiddenAncestor ? ' hiddenAncestor=' + info.hiddenAncestor : '') + ' disabled=' + info.disabled + ' readOnly=' + info.readOnly + ' tabIndex=' + info.tabIndex + ' inert=' + info.inert);
      lines.push('  styles: pointer-events=' + info.styles.pointerEvents + ' display=' + info.styles.display + ' visibility=' + info.styles.visibility + ' opacity=' + info.styles.opacity + ' overflow=' + info.styles.overflowX + '/' + info.styles.overflowY + ' position=' + info.styles.position + ' z=' + info.styles.zIndex);
      lines.push('  colors: color=' + info.styles.color + ' background=' + info.styles.backgroundColor + ' font=' + info.styles.fontWeight + ' ' + info.styles.fontSize + ' outline=' + info.styles.outline + ' shadow=' + info.styles.boxShadow);
      if (Object.keys(info.aria).length) lines.push('  aria: ' + JSON.stringify(info.aria));
      lines.push('  listeners: ' + (listeners.length ? listeners.map((l) => l.type + '×' + l.count).join(', ') : '(none on element)'));
      if (info.covered) {
        lines.push('  COVERED at center by: ' + info.blockers.map((b) => '<' + b.tag + '>' + (b.id ? '#' + b.id : '') + (b.classes && b.classes.length ? '.' + b.classes.join('.') : '') + ' "' + b.text + '" (pointer-events=' + b.pointerEvents + ', z=' + b.zIndex + ')').join('; '));
      } else {
        lines.push('  hit-test at center: ' + (info.topElement ? '<' + info.topElement.tag + '>' + (info.topElement.id ? '#' + info.topElement.id : '') + ' "' + info.topElement.text + '"' : 'none'));
      }
      return { text: lines.join('\n'), data: { ...info, listeners } };
    },
    async outline(args, flags) {
      if (!args.length) throw new Error('outline: pass ref/selector/text');
      await ensureConnected();
      const info = await callPage(pageInspect, args[0], Number(flags.nth) || 0);
      const text = 'outline: <' + info.tag + '>' + (info.id ? '#' + info.id : '') + (info.classes.length ? '.' + info.classes.slice(0, 2).join('.') : '') + ' ' + JSON.stringify(info.name) +
        ' @' + info.rect.x + ',' + info.rect.y + ' ' + info.rect.w + 'x' + info.rect.h +
        ' locator=' + info.locator.selector + (info.covered ? ' COVERED_BY=' + (info.blockers[0] ? info.blockers[0].tag + (info.blockers[0].id ? '#' + info.blockers[0].id : '') : '?') : '') +
        (info.disabled ? ' [disabled]' : '') + (info.hidden ? ' [hidden]' : '');
      return { text, data: info };
    },
    async locator(args, flags) {
      if (!args.length) throw new Error('locator: pass ref/selector/text');
      await ensureConnected();
      const info = await callPage(pageInspect, args[0], Number(flags.nth) || 0);
      return { text: 'locator: ' + info.locator.selector + ' (matches=' + info.locator.matches + ')', data: info.locator };
    },
    async 'scroll-through'(args, flags) {
      await ensureConnected();
      const r = await callPage(pageScrollThrough, { step: Number(flags.step) || Number(args[0]) || 0.8, delay: Number(flags.delay) || 30 });
      return { text: `scroll-through: ${r.steps} steps over ${r.scrollHeight}px, back at y=${r.returnedTo}`, data: r };
    },
    async 'tab-order'(args, flags) {
      await ensureConnected();
      const max = Math.max(1, Math.min(60, Number(args[0]) || Number(flags.steps) || 15));
      try { await evaluate('if(document.activeElement && document.activeElement.blur) document.activeElement.blur();'); } catch {}
      const order = [];
      let prevKey = '';
      for (let i = 1; i <= max; i++) {
        await state.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
        await state.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
        await sleep(60);
        const f = await callPage(pageFocusedInfo);
        const key = f.tag + '|' + f.id + '|' + f.name + '|' + f.rect.x + ',' + f.rect.y;
        const entry = { index: i, ...f };
        order.push(entry);
        if (flags.shots) {
          try {
            const s = await takeScreenshotData({});
            ensureDir(SHOTS_DIR);
            const p = path.join(SHOTS_DIR, 'tab-' + String(i).padStart(2, '0') + '-' + stamp() + '.png');
            fs.writeFileSync(p, Buffer.from(s.base64, 'base64'));
            entry.screenshot = path.relative(REPO, p);
          } catch {}
        }
        if (key === prevKey) { entry.stuck = true; break; }
        prevKey = key;
        if (f.tag === 'body' && i > 1) break;
      }
      const issues = [];
      for (const o of order) {
        if (!o.visible && o.tag !== 'body') issues.push('step ' + o.index + ': focused element is not visible');
        if (o.stuck) issues.push('step ' + o.index + ': focus stuck on the same element');
      }
      const data = { steps: order.length, reachable: order.filter((o) => o.tag !== 'body').length, order, issues };
      const lines = [`Tab order: ${order.length} steps, reachable=${data.reachable}`];
      for (const o of order) {
        lines.push('  ' + o.index + '. <' + o.tag + '>' + (o.id ? '#' + o.id : '') + ' ' + JSON.stringify(o.name) +
          (o.visible ? '' : ' [NOT VISIBLE]') + (o.outline === 'none' && o.boxShadow === 'none' && o.tag !== 'body' ? ' [no outline/box-shadow]' : '') +
          (o.stuck ? ' [FOCUS STUCK]' : '') + (o.screenshot ? ' ' + o.screenshot : ''));
      }
      if (issues.length) lines.push('Issues: ' + issues.join('; '));
      return { text: lines.join('\n'), data };
    },
    async 'expect-request'(args, flags) {
      if (!args.length) throw new Error('expect-request: pass URL substring or /regex/');
      const raw = args[0];
      let test;
      if (raw.length > 2 && raw.startsWith('/') && raw.lastIndexOf('/') > 0) {
        const end = raw.lastIndexOf('/');
        let re;
        try { re = new RegExp(raw.slice(1, end), raw.slice(end + 1) || 'i'); } catch (e) { throw new Error('bad regex: ' + e.message); }
        test = (u) => re.test(u);
      } else {
        const q = raw.toLowerCase();
        test = (u) => String(u).toLowerCase().includes(q);
      }
      let matches = state.requestLog.filter((r) => test(r.url));
      if (flags.method) matches = matches.filter((r) => String(r.method || '').toUpperCase() === String(flags.method).toUpperCase());
      if (flags.status !== undefined) matches = matches.filter((r) => Number(r.status) === Number(flags.status));
      if (flags['min-status'] !== undefined) matches = matches.filter((r) => Number(r.status) >= Number(flags['min-status']));
      if (flags['max-status'] !== undefined) matches = matches.filter((r) => Number(r.status) <= Number(flags['max-status']));
      if (flags.failed) matches = matches.filter((r) => r.failed);
      const need = flags.count !== undefined ? Number(flags.count) : (flags.min !== undefined ? Number(flags.min) : 1);
      if (matches.length < need) throw new Error('expect-request failed: matching requests=' + matches.length + ' < ' + need + ' for ' + raw + ' (seen total=' + state.requestLog.length + ')');
      if (flags.exact !== undefined && matches.length !== Number(flags.exact)) throw new Error('expect-request failed: matching requests=' + matches.length + ' != ' + flags.exact + ' for ' + raw);
      const lines = matches.slice(-10).map((r) => (r.method || 'GET') + ' ' + (r.failed ? 'FAIL' : (r.status || '?')) + ' ' + shortUrl(r.url));
      return { text: 'ok: ' + matches.length + ' request(s) match ' + raw + (lines.length ? '\n  ' + lines.join('\n  ') : ''), data: { pass: true, count: matches.length, requests: matches.slice(-20) } };
    },
    async 'expect-no-failed-requests'() {
      const reqFails = state.requestLog.filter((r) => r.failed || (r.status && r.status >= 400));
      const issueFails = state.issues.filter((i) => i.kind === 'http' || i.kind === 'network');
      const msgs = Array.from(new Set([...issueFails.map(issueLine), ...reqFails.map((r) => (r.status || 'FAIL') + ' ' + r.url + (r.error ? ' [' + r.error + ']' : ''))]));
      if (msgs.length) throw new Error('expect-no-failed-requests failed: ' + msgs.length + ' failed request(s)\n  ' + msgs.slice(0, 5).join('\n  '));
      return { text: 'ok: no failed requests', data: { pass: true } };
    },
    async har(args, flags) {
      await ensureConnected();
      let har;
      try {
        const r = await state.cdp.send('Network.getHAR', {}, 30000);
        har = r.har;
      } catch (e) {
        const page = await callPage(pagePerfData);
        har = { log: {
          version: '1.2', creator: { name: 'ai-debug', version: '1.2' },
          pages: [{ startedDateTime: new Date().toISOString(), id: 'page_1', title: page.title, pageTimings: { onContentLoad: page.nav ? page.nav.dcl : -1, onLoad: page.nav ? page.nav.load : -1 } }],
          entries: page.resources.map((r) => ({
            startedDateTime: new Date().toISOString(), time: r.duration,
            request: { method: 'GET', url: r.name, httpVersion: '', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: 0 },
            response: { status: 0, statusText: '', httpVersion: '', headers: [], cookies: [], content: { size: r.decoded, mimeType: '' }, redirectURL: '', headersSize: -1, bodySize: r.transfer },
            cache: {}, timings: { send: 0, wait: 0, receive: r.duration },
          })),
        } };
      }
      const p = path.resolve(REPO, args[0] || flags.out || path.join('.aidebug', 'har-' + stamp() + '.har'));
      ensureDir(path.dirname(p));
      fs.writeFileSync(p, JSON.stringify(har, null, 2));
      const entries = (har.log && har.log.entries) || [];
      return { text: 'HAR: ' + entries.length + ' entries -> ' + path.relative(REPO, p), data: { path: path.relative(REPO, p), entries: entries.length } };
    },
    async mock(args, flags) {
      await ensureConnected();
      if (!args.length && !flags.clear) {
        return { text: 'mocks: ' + (state.mocks.length ? state.mocks.map((m) => m.pattern + ' -> ' + (m.fail ? 'FAIL(' + m.errorReason + ')' : m.status + ' ' + m.contentType)).join('; ') : '(none)'), data: { mocks: state.mocks } };
      }
      if (flags.clear || args[0] === 'off' || args[0] === '--clear') {
        state.mocks = [];
        try { await state.cdp.send('Fetch.disable'); } catch {}
        return { text: 'mocks cleared', data: { mocks: [] } };
      }
      const pattern = args[0];
      let body = '';
      if (flags['body-file']) body = fs.readFileSync(path.resolve(REPO, String(flags['body-file'])), 'utf8');
      else if (flags.body !== undefined) body = String(flags.body);
      let re = null;
      if (pattern.length > 2 && pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
        const end = pattern.lastIndexOf('/');
        re = new RegExp(pattern.slice(1, end), pattern.slice(end + 1) || 'i');
      }
      const m = {
        pattern, re, status: flags.status !== undefined ? Number(flags.status) : 200, body,
        contentType: flags['content-type'] ? String(flags['content-type']) : 'application/json',
        delayMs: Number(flags['delay-ms']) || 0, fail: !!flags.fail, errorReason: flags.reason ? String(flags.reason) : 'Failed',
      };
      state.mocks.push(m);
      if (state.mocks.length === 1) await state.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      return { text: 'mock active: ' + pattern + ' -> ' + (m.fail ? 'FAIL ' + m.errorReason : m.status + ' ' + m.contentType + ' (' + body.length + 'B)') + ' (' + state.mocks.length + ' total)', data: { mocks: state.mocks } };
    },
    async ws(args, flags) {
      if (flags.clear) { state.wsFrames = []; return { text: 'WebSocket frames cleared', data: [] }; }
      const limit = Number(flags.limit) || 50;
      const list = state.wsFrames.slice(-limit);
      const lines = list.map((f) => f.direction.toUpperCase() + ' [' + (f.opcode !== undefined ? f.opcode : '?') + '] ' + trunc(f.data, 300));
      return { text: lines.length ? lines.join('\n') : '(no WebSocket frames)', data: list };
    },
    async security(args, flags) {
      await ensureConnected();
      const page = await callPage(pageSecurityChecks);
      const issues = page.issues.slice();
      const headers = state.mainHeaders || {};
      const hget = (name) => { for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name.toLowerCase()) return String(v); return ''; };
      if (Object.keys(headers).length) {
        if (!hget('content-security-policy')) issues.push({ severity: 'warn', type: 'missing-csp', message: 'Content-Security-Policy header is missing', locator: page.url });
        if (!hget('x-content-type-options')) issues.push({ severity: 'warn', type: 'missing-nosniff', message: 'X-Content-Type-Options: nosniff header is missing', locator: page.url });
        if (!hget('referrer-policy')) issues.push({ severity: 'warn', type: 'missing-referrer-policy', message: 'Referrer-Policy header is missing', locator: page.url });
        if (!hget('x-frame-options') && !/frame-ancestors/i.test(hget('content-security-policy'))) issues.push({ severity: 'warn', type: 'missing-frame-protection', message: 'X-Frame-Options / CSP frame-ancestors header is missing', locator: page.url });
      } else {
        issues.push({ severity: 'info', type: 'headers-unavailable', message: 'main document response headers were not captured (attached after navigation?); header checks skipped', locator: page.url });
      }
      try {
        const ck = await state.cdp.send('Network.getCookies', { urls: [page.url] });
        for (const c of (ck.cookies || [])) {
          if (page.isHttps && !c.secure) issues.push({ severity: 'warn', type: 'cookie-insecure', message: 'cookie "' + c.name + '" without Secure flag on HTTPS', locator: c.domain + (c.path || '') });
          if (c.sameSite === undefined || (c.sameSite === 'None' && !c.secure)) issues.push({ severity: 'warn', type: 'cookie-samesite', message: 'cookie "' + c.name + '" SameSite=' + (c.sameSite || 'unspecified'), locator: c.domain + (c.path || '') });
        }
      } catch {}
      const errors = issues.filter((i) => i.severity === 'error').length;
      const warnings = issues.filter((i) => i.severity === 'warn').length;
      const passed = errors === 0 && !(flags.strict && warnings > 0);
      const report = {
        kind: 'security', url: page.url, passed, errors, warnings, issues,
        headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v).slice(0, 300)])),
        finishedAt: new Date().toISOString(),
      };
      const lines = [`Security audit — ${passed ? 'PASS' : 'FAIL'} (${errors} errors, ${warnings} warnings)`];
      for (const i of issues) lines.push(`  ${i.severity === 'error' ? '✗' : (i.severity === 'warn' ? '!' : '·')} [${i.type}] ${i.message}`);
      if (!issues.length) lines.push('  no issues found');
      const saved = storeBugReport('security', report, lines);
      report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath; report.htmlPath = saved.htmlPath;
      lines.push('Report: ' + report.reportPath);
      return { text: lines.join('\n'), data: report };
    },
    async perf(args, flags) {
      await ensureConnected();
      const d = await collectPerf();
      let text = formatPerfText(d);
      if (flags.save) {
        const p = outPath(flags.save, '');
        ensureDir(path.dirname(p));
        fs.writeFileSync(p, JSON.stringify(d, null, 2) + '\n');
        d.saved = path.relative(REPO, p);
        text += '\nSaved: ' + d.saved;
      }
      if (flags.compare) {
        const bp = path.resolve(flags.compare);
        let base;
        try { base = JSON.parse(fs.readFileSync(bp, 'utf8')); } catch (e) { throw new Error('perf baseline not found: ' + bp); }
        const cur = perfScalars(d), prev = perfScalars(base);
        const threshold = Number(flags.threshold ?? 25);
        const noise = {
          ttfb_ms: 5, dcl_ms: 10, load_ms: 20, fcp_ms: 30, lcp_ms: 30, cls: 0.05,
          longtask_count: 1, longtask_max_ms: 20, longtask_total_ms: 20, script_ms: 10,
          task_ms: 10, layout_ms: 5, recalc_style_ms: 5, js_heap_used_mb: 2, nodes: 50,
          js_event_listeners: 5, requests: 2, transfer_kb: 20,
        };
        const rows = [];
        const regressions = [];
        for (const key of Object.keys(cur)) {
          const bv = Number(prev[key]) || 0, cv = Number(cur[key]) || 0;
          const delta = cv - bv;
          const pct = bv > 0 ? delta / bv * 100 : (cv > 0 ? null : 0);
          const limitAbs = noise[key] !== undefined ? noise[key] : 1;
          const reg = delta > limitAbs && (pct === null ? true : pct > threshold);
          if (reg) regressions.push(key);
          rows.push({ key, before: bv, after: cv, delta: Math.round(delta * 100) / 100, pct: pct === null ? null : Math.round(pct * 10) / 10, regression: reg });
        }
        d.compare = { baseline: bp, thresholdPercent: threshold, rows, regressions, pass: regressions.length === 0 };
        d.passed = regressions.length === 0;
        text += '\nCompare vs ' + path.relative(REPO, bp) + ' (limit +' + threshold + '%): ' + (d.passed ? 'PASS' : 'FAIL');
        for (const r of rows) {
          const pctTxt = r.pct === null ? 'new' : (r.pct >= 0 ? '+' : '') + r.pct + '%';
          text += '\n  ' + (r.regression ? '! ' : '  ') + r.key + ': ' + r.before + ' -> ' + r.after + ' (' + pctTxt + ')' + (r.regression ? ' REGRESSION' : '');
        }
      }
      return { text, data: d };
    },
    async 'expect-perf'(args, flags) {
      const map = [
        ['max-ttfb-ms', 'ttfb_ms'], ['max-dcl-ms', 'dcl_ms'], ['max-load-ms', 'load_ms'],
        ['max-fcp-ms', 'fcp_ms'], ['max-lcp-ms', 'lcp_ms'], ['max-cls', 'cls'],
        ['max-longtask-count', 'longtask_count'], ['max-longtask-ms', 'longtask_max_ms'],
        ['max-longtask-total-ms', 'longtask_total_ms'], ['max-script-ms', 'script_ms'],
        ['max-task-ms', 'task_ms'], ['max-layout-ms', 'layout_ms'],
        ['max-recalc-style-ms', 'recalc_style_ms'], ['max-heap-mb', 'js_heap_used_mb'],
        ['max-nodes', 'nodes'], ['max-listeners', 'js_event_listeners'],
        ['max-requests', 'requests'], ['max-transfer-kb', 'transfer_kb'],
      ];
      const present = map.filter(([flag]) => flags[flag] !== undefined);
      if (!present.length) throw new Error('expect-perf: pass at least one budget flag (e.g. --max-load-ms 1500 --max-lcp-ms 2000 --max-cls 0.1 --max-heap-mb 50)');
      await ensureConnected();
      const d = await collectPerf();
      const s = perfScalars(d);
      const failures = [];
      const budgets = {};
      for (const [flag, key] of present) {
        const lim = Number(flags[flag]);
        if (!isFinite(lim)) throw new Error('bad value for --' + flag);
        budgets[key] = { limit: lim, actual: s[key] };
        if (s[key] > lim) failures.push(key + '=' + s[key] + ' > ' + lim);
      }
      if (failures.length) throw new Error('expect-perf failed: ' + failures.join('; '));
      return { text: 'ok: perf within budget (' + Object.keys(budgets).length + ' checks)', data: { pass: true, budgets, scalars: s } };
    },
    async profile(args, flags) {
      await ensureConnected();
      const startProf = async () => {
        await state.cdp.send('Profiler.enable');
        await state.cdp.send('Profiler.setSamplingInterval', { interval: Number(flags.interval) || 500 });
        await state.cdp.send('Profiler.start');
        state.profiler = { started: Date.now() };
      };
      const stopProf = async (outArg) => {
        const startedAt = state.profiler ? state.profiler.started : Date.now();
        const res = await state.cdp.send('Profiler.stop', {}, 30000);
        state.profiler = null;
        try { await state.cdp.send('Profiler.disable'); } catch {}
        const analysis = analyzeCpuProfile(res.profile || {}, Number(flags.top) || 15);
        const p = outPath(outArg || flags.out, path.join('.aidebug', 'profiles', 'cpu-' + stamp() + '.cpuprofile'));
        ensureDir(path.dirname(p));
        fs.writeFileSync(p, JSON.stringify(res.profile || {}));
        const rel = path.relative(REPO, p);
        const lines = ['CPU profile: ' + rel + ' (' + analysis.durationMs + 'ms, ' + analysis.samples + ' samples, wall ' + (Date.now() - startedAt) + 'ms)'];
        for (const t of analysis.top) {
          lines.push('  ' + String(t.selfMs).padStart(7) + 'ms ' + String(t.selfPct).padStart(5) + '%  ' + t.func + (t.url ? ' (' + shortUrl(t.url) + ':' + t.line + ')' : ''));
        }
        return { text: lines.join('\n'), data: { ...analysis, path: rel } };
      };
      const sub = String(args[0] || '');
      if (sub === 'start') {
        if (state.profiler) throw new Error('profiler already running; run "profile stop"');
        await startProf();
        return { text: 'profiler started', data: { started: true } };
      }
      if (sub === 'stop') {
        if (!state.profiler) throw new Error('profiler is not running (run "profile start" first)');
        return stopProf(args[1] || flags.out);
      }
      if (state.profiler) throw new Error('profiler already running; run "profile stop" or wait for duration mode');
      const ms = Math.max(50, Math.min(60000, Number(args[0]) || Number(flags.duration) || 1000));
      await startProf();
      await sleep(ms);
      return stopProf(args[1] || flags.out);
    },
    async trace(args, flags) {
      await ensureConnected();
      const startTrace = async () => {
        if (state.tracer) throw new Error('trace already running; run "trace stop"');
        state.tracer = { events: [], started: Date.now(), resolveDone: null };
        await state.cdp.send('Tracing.start', {
          categories: flags.categories || 'devtools.timeline,v8,blink.user_timing,loading,disabled-by-default-devtools.timeline',
          transferMode: 'ReportEvents',
        });
      };
      const stopTrace = async (outArg) => {
        if (!state.tracer) throw new Error('trace is not active');
        const tr = state.tracer;
        const done = new Promise((resolve) => { tr.resolveDone = resolve; });
        await state.cdp.send('Tracing.end');
        await Promise.race([done, sleep(12000)]);
        const events = tr.events;
        const started = tr.started;
        state.tracer = null;
        const p = outPath(outArg || flags.out, path.join('.aidebug', 'profiles', 'trace-' + stamp() + '.json'));
        ensureDir(path.dirname(p));
        fs.writeFileSync(p, JSON.stringify({ traceEvents: events }));
        const counts = {};
        for (const e of events) if (e && e.name) counts[e.name] = (counts[e.name] || 0) + 1;
        const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
        const rel = path.relative(REPO, p);
        const lines = ['Trace: ' + rel + ' (' + events.length + ' events, ' + (Date.now() - started) + 'ms)'];
        if (top.length) lines.push('Top events: ' + top.map(([n, c]) => n + '×' + c).join(', '));
        return { text: lines.join('\n'), data: { path: rel, events: events.length, durationMs: Date.now() - started, topEvents: top.map(([name, count]) => ({ name, count })) } };
      };
      const sub = String(args[0] || '');
      if (sub === 'start') { await startTrace(); return { text: 'trace started', data: { started: true } }; }
      if (sub === 'stop') return stopTrace(args[1] || flags.out);
      const ms = Math.max(50, Math.min(60000, Number(args[0]) || Number(flags.duration) || 1000));
      await startTrace();
      await sleep(ms);
      return stopTrace(args[1] || flags.out);
    },
    async coverage(args, flags) {
      await ensureConnected();
      const sub = String(args[0] || '');
      if (sub === 'start') {
        await state.cdp.send('Profiler.enable');
        await state.cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
        try { await state.cdp.send('CSS.enable'); } catch {}
        try { await state.cdp.send('CSS.startRuleUsageTracking'); } catch {}
        await sleep(60);
        state.coverage = { started: Date.now() };
        return { text: 'coverage started (Profiler + CSS)', data: { started: true } };
      }
      if (sub !== 'stop') throw new Error('coverage: use "coverage start" then "coverage stop [out]"');
      if (!state.coverage) throw new Error('coverage is not active (run "coverage start" first)');
      const started = state.coverage.started;
      state.coverage = null;
      const covRes = await state.cdp.send('Profiler.takePreciseCoverage');
      try { await state.cdp.send('Profiler.stopPreciseCoverage'); } catch {}
      let ruleUsage = [];
      try { const r = await state.cdp.send('CSS.stopRuleUsageTracking'); ruleUsage = r.ruleUsage || []; } catch {}
      try { await state.cdp.send('CSS.disable'); } catch {}
      const jsMap = new Map();
      for (const s of (covRes.result || [])) {
        if (!s.url || /^devtools:/.test(s.url)) continue;
        let total = 0;
        const usedRanges = [];
        for (const fn of (s.functions || [])) {
          for (const r of (fn.ranges || [])) {
            if (r.endOffset > total) total = r.endOffset;
            if (r.count > 0 && r.endOffset > r.startOffset) usedRanges.push([r.startOffset, r.endOffset]);
          }
        }
        if (!total) continue;
        usedRanges.sort((a, b) => a[0] - b[0]);
        let used = 0, curStart = -1, curEnd = -1;
        for (const [st, en] of usedRanges) {
          if (st > curEnd) {
            if (curEnd > curStart) used += curEnd - curStart;
            curStart = st; curEnd = en;
          } else if (en > curEnd) curEnd = en;
        }
        if (curEnd > curStart) used += curEnd - curStart;
        used = Math.min(used, total);
        const prev = jsMap.get(s.url) || { url: s.url, total: 0, used: 0 };
        prev.total += total; prev.used += used;
        jsMap.set(s.url, prev);
      }
      const js = Array.from(jsMap.values()).map((x) => ({
        url: x.url, totalBytes: x.total, usedBytes: x.used, unusedBytes: x.total - x.used,
        unusedPct: Math.round((1 - x.used / x.total) * 1000) / 10,
      })).sort((a, b) => b.unusedBytes - a.unusedBytes);
      const cssMap = new Map();
      for (const r of ruleUsage) {
        const meta = state.styleSheets.get(r.styleSheetId) || { sourceURL: '(inline/unknown)', length: 0 };
        const prev = cssMap.get(r.styleSheetId) || {
          styleSheetId: r.styleSheetId, url: meta.sourceURL || '(inline)',
          total: meta.length || 0, used: 0,
        };
        if (r.used) prev.used += Math.max(0, r.endOffset - r.startOffset);
        cssMap.set(r.styleSheetId, prev);
      }
      for (const [id, v] of cssMap) {
        if (!v.total) {
          try { const t = await state.cdp.send('CSS.getStyleSheetText', { styleSheetId: id }); v.total = (t.text || '').length; } catch {}
        }
      }
      const css = Array.from(cssMap.values()).filter((x) => x.total > 0).map((x) => ({
        ...x, used: Math.min(x.used, x.total), unusedBytes: Math.max(0, x.total - x.used),
        unusedPct: Math.round((1 - Math.min(1, x.used / x.total)) * 1000) / 10,
      })).sort((a, b) => b.unusedBytes - a.unusedBytes);
      const jsTotals = js.reduce((a, x) => ({ total: a.total + x.totalBytes, used: a.used + x.usedBytes, unused: a.unused + x.unusedBytes }), { total: 0, used: 0, unused: 0 });
      const cssTotals = css.reduce((a, x) => ({ total: a.total + x.total, used: a.used + x.used, unused: a.unused + x.unusedBytes }), { total: 0, used: 0, unused: 0 });
      const page = await getPageState();
      const report = {
        url: page.url, startedAt: new Date(started).toISOString(), js, css,
        totals: { js: jsTotals, css: cssTotals },
      };
      const rp = outPath(args[1] || flags.out, path.join('.aidebug', 'reports', 'coverage-' + stamp() + '.json'));
      ensureDir(path.dirname(rp));
      fs.writeFileSync(rp, JSON.stringify(report, null, 2));
      report.reportPath = path.relative(REPO, rp);
      const lines = ['Coverage: ' + report.url,
        `JS: used ${Math.round(jsTotals.used / 1024)}KB / ${Math.round(jsTotals.total / 1024)}KB (${jsTotals.total ? Math.round(jsTotals.used / jsTotals.total * 100) : 100}%), unused ${Math.round(jsTotals.unused / 1024)}KB`];
      for (const x of js.slice(0, 8)) lines.push(`  ${x.unusedPct}% unused (${Math.round(x.unusedBytes / 1024)}KB) ${shortUrl(x.url)}`);
      if (css.length) {
        lines.push(`CSS: used ${Math.round(cssTotals.used / 1024)}KB / ${Math.round(cssTotals.total / 1024)}KB, unused ${Math.round(cssTotals.unused / 1024)}KB`);
        for (const x of css.slice(0, 5)) lines.push(`  ${x.unusedPct}% unused (${Math.round(x.unusedBytes / 1024)}KB) ${shortUrl(x.url)}`);
      }
      lines.push('Report: ' + report.reportPath);
      return { text: lines.join('\n'), data: report };
    },
    async waterfall(args, flags) {
      await ensureConnected();
      const page = await callPage(pagePerfData);
      const limit = Number(flags.limit) || 20;
      const sort = String(flags.sort || 'duration');
      const resources = page.resources.slice();
      resources.sort((a, b) => sort === 'size' ? (b.transfer - a.transfer || b.decoded - a.decoded)
        : sort === 'start' ? a.start - b.start : b.duration - a.duration);
      const shown = limit > 0 ? resources.slice(0, limit) : resources;
      const summary = {
        requests: resources.length,
        transfer_kb: Math.round(resources.reduce((a, r) => a + r.transfer, 0) / 1024 * 10) / 10,
        decoded_kb: Math.round(resources.reduce((a, r) => a + r.decoded, 0) / 1024 * 10) / 10,
        byType: page.resourceSummary,
      };
      const lines = ['Waterfall: ' + page.url, `Requests: ${summary.requests}, transfer=${summary.transfer_kb}KB decoded=${summary.decoded_kb}KB`];
      const by = Object.entries(page.resourceSummary || {}).map(([k, v]) => `${k}:${v.count}/${Math.round(v.transfer / 1024 * 10) / 10}KB/${v.duration}ms`);
      if (by.length) lines.push('By type: ' + by.join('  '));
      lines.push('Top (' + sort + '):');
      for (const r of shown) {
        lines.push('  ' + String(r.duration + 'ms').padStart(7) + '  ' + String(r.transfer + 'B').padStart(9) + '  start=' + String(r.start + 'ms').padStart(6) + '  ' + String(r.type).padEnd(8) + '  ' + shortUrl(r.name));
      }
      return { text: lines.join('\n'), data: { url: page.url, summary, resources: shown } };
    },
    async memory(args, flags) {
      await ensureConnected();
      if (flags.gc) { try { await state.cdp.send('HeapProfiler.collectGarbage'); } catch {} }
      let heap = {};
      try { heap = await state.cdp.send('Runtime.getHeapUsage'); } catch {}
      let counters = {};
      try { counters = await state.cdp.send('Memory.getDOMCounters'); } catch {}
      const page = await callPage(pagePerfData);
      const data = {
        url: page.url,
        heap: {
          used_mb: Math.round((heap.usedSize || 0) / 1048576 * 100) / 100,
          total_mb: Math.round((heap.totalSize || 0) / 1048576 * 100) / 100,
        },
        dom: {
          documents: counters.documents ?? null, nodes: counters.nodes ?? null,
          js_event_listeners: counters.jsEventListeners ?? null, elements: page.dom.nodes,
        },
        timestamp: new Date().toISOString(),
      };
      const lines = ['Memory: ' + data.url,
        `JS heap: used=${data.heap.used_mb}MB total=${data.heap.total_mb}MB`,
        `DOM: documents=${data.dom.documents} nodes=${data.dom.nodes} listeners=${data.dom.js_event_listeners} elements=${data.dom.elements}`];
      return { text: lines.join('\n'), data };
    },
    async fps(args, flags) {
      await ensureConnected();
      const ms = Number(args[0]) || Number(flags.ms) || 1000;
      const r = await callPage(pageFps, ms);
      const text = `FPS: ${r.fps} over ${r.duration}ms (${r.frames} frames), avg frame=${r.avgFrameMs}ms p95=${r.p95FrameMs}ms max=${r.maxFrameMs}ms janky=${r.jankyFrames} visibility=${r.visibility}`;
      return { text, data: r };
    },
    async 'device-perf'(args, flags) {
      if (!cfg.adb) throw new Error('device-perf is only available in android sessions');
      const pkg = cfg.adb.pkg;
      const pid = devicePid();
      const out = { serial: cfg.adb.serial, pkg, pid: Number(pid) || 0 };
      const run = (a) => {
        try { return adbExec(['shell', ...a], { timeout: 12000 }).stdout || ''; } catch { return ''; }
      };
      const mem = run(['dumpsys', 'meminfo', pkg]);
      let pssKb = 0, m;
      if ((m = mem.match(/TOTAL PSS:\s*(\d+)/))) pssKb = Number(m[1]);
      else if ((m = mem.match(/^\s*TOTAL\s+(\d+)/m))) pssKb = Number(m[1]);
      out.pss_mb = Math.round(pssKb / 1024 * 10) / 10;
      let cpu = null;
      const cpuinfo = run(['dumpsys', 'cpuinfo']);
      for (const l of cpuinfo.split(/\r?\n/)) {
        if (l.includes(pkg)) {
          const mm = l.match(/([\d.]+)%/);
          if (mm) { cpu = Number(mm[1]); break; }
        }
      }
      if (cpu === null && pid) {
        const top = run(['top', '-b', '-n', '1', '-p', pid]);
        const tl = top.split(/\r?\n/).find((l) => new RegExp('\\s' + pid + '\\s').test(l));
        if (tl) {
          const nums = tl.trim().split(/\s+/);
          const idx = nums.findIndex((x) => Number(x) === Number(pid));
          if (idx >= 0) {
            for (let i = idx + 1; i < Math.min(nums.length, idx + 9); i++) {
              if (/^\d+(\.\d+)?$/.test(nums[i])) { cpu = Number(nums[i]); break; }
            }
          }
        }
      }
      out.cpu_percent = cpu;
      const gfx = run(['dumpsys', 'gfxinfo', pkg]);
      const g = {};
      let g2;
      if ((g2 = gfx.match(/Total frames rendered:\s*(\d+)/))) g.total_frames = Number(g2[1]);
      if ((g2 = gfx.match(/Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/))) { g.janky_frames = Number(g2[1]); g.janky_percent = Number(g2[2]); }
      if ((g2 = gfx.match(/50th percentile:\s*(\d+)ms/))) g.p50_ms = Number(g2[1]);
      if ((g2 = gfx.match(/90th percentile:\s*(\d+)ms/))) g.p90_ms = Number(g2[1]);
      if ((g2 = gfx.match(/95th percentile:\s*(\d+)ms/))) g.p95_ms = Number(g2[1]);
      if ((g2 = gfx.match(/99th percentile:\s*(\d+)ms/))) g.p99_ms = Number(g2[1]);
      out.gfx = g;
      const bat = run(['dumpsys', 'battery']);
      let b;
      if ((b = bat.match(/level:\s*(\d+)/))) out.battery_percent = Number(b[1]);
      if ((b = bat.match(/temperature:\s*(\d+)/))) out.temperature_c = Number(b[1]) / 10;
      const lines = ['Device perf: ' + out.serial + ' ' + pkg + (out.pid ? ' pid=' + out.pid : ''),
        'PSS: ' + out.pss_mb + ' MB' + (out.cpu_percent != null ? '  CPU: ' + out.cpu_percent + '%' : ''),
        'Battery: ' + (out.battery_percent ?? '?') + '%' + (out.temperature_c != null ? ' temp=' + out.temperature_c + '°C' : '')];
      if (g.total_frames !== undefined) {
        lines.push('Frames: total=' + g.total_frames + ' janky=' + (g.janky_frames ?? '?') + ' (' + (g.janky_percent ?? '?') + '%) p50=' + (g.p50_ms ?? '?') + 'ms p90=' + (g.p90_ms ?? '?') + 'ms p95=' + (g.p95_ms ?? '?') + 'ms p99=' + (g.p99_ms ?? '?') + 'ms');
      }
      return { text: lines.join('\n'), data: out };
    },
    async bugtest(args, flags) {
      const sub = String(args[0] || '');
      if (sub === 'crawl') return runBugCrawl(flags);
      if (sub === 'fuzz') return runBugFuzz(flags);
      if (sub === 'props') {
        if (!args[1]) throw new Error('bugtest props: pass property JSON file');
        const file = path.resolve(REPO, args[1]);
        let spec;
        try { spec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('cannot read props file ' + file + ': ' + e.message); }
        return runBugProps(spec, flags, file);
      }
      if (sub === 'report') {
        let file = args[1] ? path.resolve(REPO, args[1]) : '';
        if (!file) {
          let files = [];
          try { files = fs.readdirSync(BUGS_DIR).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(path.join(BUGS_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t); } catch {}
          if (!files.length) throw new Error('no bug reports in .aidebug/bugs (run bugtest crawl/fuzz/props or visual check first)');
          file = path.join(BUGS_DIR, files[0].f);
        }
        let rep;
        try { rep = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('cannot read report ' + file + ': ' + e.message); }
        const lines = ['Report: ' + file];
        if (rep.kind) lines.push('kind: ' + rep.kind + (rep.name ? ' (' + rep.name + ')' : '') + (rep.passed !== undefined ? ' — ' + (rep.passed ? 'PASS' : 'FAIL') : ''));
        if (rep.bugs) {
          lines.push('bugs: ' + rep.bugs.length + ' (' + rep.bugs.filter((b) => b.severity === 'error').length + ' errors)');
          for (const b of rep.bugs.slice(0, 60)) lines.push(`  #${b.id} [${b.severity}] [${b.kind}] ${b.message}` + (b.screenshot ? ' [' + b.screenshot + ']' : ''));
        }
        if (rep.cases) {
          lines.push('cases: ' + rep.cases.length);
          for (const c of rep.cases) lines.push((c.ok ? '✓ ' : '✗ ') + c.name + (c.ok ? '' : ' — ' + (c.failures[0] ? c.failures[0].cmd + ': ' + c.failures[0].error : '')));
        }
        if (rep.results) {
          lines.push('results: ' + rep.results.length);
          for (const r of rep.results) lines.push((r.ok ? '✓ ' : '✗ ') + r.key + (r.diffPercent !== undefined ? ' diff=' + r.diffPercent + '%' : '') + (r.error ? ' — ' + r.error : ''));
        }
        if (rep.violations) {
          lines.push('violations: ' + rep.violations.length);
          for (const v of rep.violations.slice(0, 40)) lines.push(`  [${v.impact}] ${v.id}: ${v.help} (${v.nodes})`);
        }
        return { text: lines.join('\n'), data: rep };
      }
      if (sub === 'minimize') return runBugMinimize(flags, args[1], args[2] || flags.bug);
      if (sub === 'compare') {
        if (!args[1]) throw new Error('bugtest compare: pass old report JSON [new report JSON]');
        const oldFile = path.resolve(REPO, args[1]);
        let newFile = args[2] ? path.resolve(REPO, args[2]) : '';
        if (!newFile) {
          let files = [];
          try { files = fs.readdirSync(BUGS_DIR).filter((f) => f.endsWith('.json') && path.join(BUGS_DIR, f) !== oldFile).map((f) => ({ f, t: fs.statSync(path.join(BUGS_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t); } catch {}
          if (!files.length) throw new Error('bugtest compare: no second report found (pass new report JSON)');
          newFile = path.join(BUGS_DIR, files[0].f);
        }
        let oldRep, newRep;
        try { oldRep = JSON.parse(fs.readFileSync(oldFile, 'utf8')); } catch (e) { throw new Error('cannot read old report ' + oldFile + ': ' + e.message); }
        try { newRep = JSON.parse(fs.readFileSync(newFile, 'utf8')); } catch (e) { throw new Error('cannot read new report ' + newFile + ': ' + e.message); }
        const knownPats = loadAllowlist(flags);
        const diff = compareBugReports(oldRep, newRep, knownPats);
        const newErrors = diff.newBugs.filter((b) => b.bug.severity === 'error').length;
        const passed = newErrors === 0;
        const report = {
          kind: 'compare', passed, old: path.relative(REPO, oldFile), new: path.relative(REPO, newFile),
          counts: { new: diff.newBugs.length, fixed: diff.fixed.length, persisted: diff.persisted.length, known: diff.known.length },
          newBugs: diff.newBugs, fixed: diff.fixed, persisted: diff.persisted, knownBugs: diff.known,
          finishedAt: new Date().toISOString(),
        };
        const lines = [`Bugtest compare — ${passed ? 'PASS' : 'FAIL'} (new=${diff.newBugs.length}, fixed=${diff.fixed.length}, persisted=${diff.persisted.length}, known=${diff.known.length})`];
        for (const x of diff.newBugs.slice(0, 40)) lines.push('  + NEW [' + x.bug.severity + '] [' + x.bug.kind + '] ' + x.bug.message);
        for (const x of diff.fixed.slice(0, 40)) lines.push('  - FIXED [' + x.bug.kind + '] ' + x.bug.message);
        for (const x of diff.known.slice(0, 20)) lines.push('  · KNOWN [' + x.bug.kind + '] ' + x.bug.message);
        const saved = storeBugReport('bugtest-compare', report, lines);
        report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath; report.htmlPath = saved.htmlPath;
        lines.push('Report: ' + report.reportPath);
        return { text: lines.join('\n'), data: report };
      }
      throw new Error('bugtest: use crawl | fuzz | props <file> | minimize [report] [bugId] | compare <old> [new] | report [file]');
    },
    async props(args, flags) {
      if (!args.length) throw new Error('props: pass property JSON file');
      const file = path.resolve(REPO, args[0]);
      let spec;
      try { spec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('cannot read props file ' + file + ': ' + e.message); }
      return runBugProps(spec, flags, file);
    },
    async a11y(args, flags) {
      await ensureConnected();
      const axePath = flags.axe ? path.resolve(flags.axe) : path.join(path.dirname(__filename), 'vendor', 'axe.min.js');
      let src;
      try { src = fs.readFileSync(axePath, 'utf8'); } catch (e) { throw new Error('axe-core not found at ' + axePath + ' (put axe.min.js in tools/vendor or pass --axe path)'); }
      const hasAxe = await evaluate('typeof window.axe !== "undefined"');
      if (!hasAxe) {
        try { await rawEvaluate(src + '\n;//# sourceURL=axe.min.js', { returnByValue: false }); }
        catch (e) { throw new Error('axe-core injection failed: ' + e.message); }
      }
      const tags = flags.tags ? String(flags.tags).split(',').map((s) => s.trim()).filter(Boolean) : [];
      const context = args[0] || flags.context || '';
      const res = await callPage(pageAxeRun, { context: context || null, tags });
      const axeViolations = res.violations || [];
      const axViolations = flags['no-ax'] ? [] : await collectAxIssues();
      const violations = axeViolations.concat(axViolations);
      const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
      for (const v of violations) counts[v.impact || 'minor'] = (counts[v.impact || 'minor'] || 0) + 1;
      const serious = counts.critical + counts.serious;
      let passed = flags.strict ? violations.length === 0 : serious === 0;
      let compareInfo = null;
      if (flags.compare) {
        const bp = path.resolve(flags.compare);
        let baseRep;
        try { baseRep = JSON.parse(fs.readFileSync(bp, 'utf8')); } catch (e) { throw new Error('a11y baseline not found: ' + bp); }
        const sig = (v) => (v.id || '') + '|' + (v.impact || '') + '|' + (v.targets && v.targets[0] ? (v.targets[0].target || v.targets[0].failureSummary || '') : '');
        const oldSet = new Map((baseRep.violations || []).map((v) => [sig(v), v]));
        const newSet = new Map(violations.map((v) => [sig(v), v]));
        const newly = violations.filter((v) => !oldSet.has(sig(v)));
        const resolved = (baseRep.violations || []).filter((v) => !newSet.has(sig(v)));
        const persisted = violations.filter((v) => oldSet.has(sig(v)));
        const newSerious = newly.filter((v) => v.impact === 'critical' || v.impact === 'serious').length;
        passed = flags.strict ? newly.length === 0 : newSerious === 0;
        compareInfo = { baseline: bp, new: newly, resolved, persisted, pass: passed };
      }
      ensureDir(AUDITS_DIR);
      ensureDir(REPORTS_DIR);
      const base = 'a11y-' + stamp();
      const file = path.join(AUDITS_DIR, base + '.json');
      const mdFile = path.join(REPORTS_DIR, base + '.md');
      const htmlFile = path.join(REPORTS_DIR, base + '.html');
      const report = {
        kind: 'a11y', name: 'a11y', url: res.url, title: res.title, engine: res.testEngine,
        counts: { violations: violations.length, axe: axeViolations.length, ax: axViolations.length, ...counts, passes: res.passes, incomplete: res.incomplete },
        violations, passed, compare: compareInfo || undefined,
        reportPath: path.relative(REPO, file), markdownPath: path.relative(REPO, mdFile), htmlPath: path.relative(REPO, htmlFile),
      };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      const lines = ['A11y (axe-core ' + ((res.testEngine && res.testEngine.version) || '') + ' + AX tree): ' + res.url,
        `Violations: ${violations.length} (critical=${counts.critical}, serious=${counts.serious}, moderate=${counts.moderate}, minor=${counts.minor}), axe=${axeViolations.length}, ax=${axViolations.length}, passes=${res.passes}, incomplete=${res.incomplete}`];
      for (const v of violations) {
        lines.push(`${String(v.impact).toUpperCase().padEnd(8)} ${v.id}${v.source === 'ax' ? ' [ax]' : ''}: ${v.help} — ${v.nodes} node(s)` + (v.targets && v.targets[0] ? ' (' + v.targets[0].target + ')' : ''));
      }
      if (!violations.length) lines.push('No accessibility violations.');
      if (compareInfo) {
        lines.push('Compare vs ' + path.relative(REPO, compareInfo.baseline) + ': new=' + compareInfo.new.length + ', resolved=' + compareInfo.resolved.length + ', persisted=' + compareInfo.persisted.length + ' — ' + (compareInfo.pass ? 'PASS' : 'FAIL'));
        for (const v of compareInfo.new.slice(0, 20)) lines.push('  + NEW [' + v.impact + '] ' + v.id + ': ' + v.help);
      }
      lines.push('Report: ' + report.reportPath);
      if (flags.save) {
        const sp = path.resolve(flags.save);
        ensureDir(path.dirname(sp));
        fs.writeFileSync(sp, JSON.stringify(report, null, 2));
        lines.push('Baseline saved: ' + path.relative(REPO, sp));
      }
      fs.writeFileSync(mdFile, '# ai-debug a11y\n\n```\n' + lines.join('\n') + '\n```\n');
      const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      fs.writeFileSync(htmlFile, '<!doctype html><html><head><meta charset="utf-8"><title>a11y ' + esc(res.url) + '</title></head><body><h1>A11y: ' + esc(res.url) + '</h1><pre>' + esc(lines.join('\n')) + '</pre></body></html>');
      return { text: lines.join('\n'), data: report };
    },
    async visual(args, flags) {
      await ensureConnected();
      const sub = String(args[0] || '');
      if (!['baseline', 'check'].includes(sub)) throw new Error('visual: use "visual baseline --name NAME --url PATH ..." or "visual check --name NAME"');
      const name = flags.name || (args[1] ? String(args[1]) : 'default');
      const safeName = name.replace(/[^\w.-]+/g, '_');
      const vdir = path.join(VISUAL_DIR, safeName);
      const manifestPath = path.join(vdir, 'manifest.json');
      let manifest;
      if (sub === 'baseline') {
        const urlArg = flags.url || args[2] || '/index.html';
        const viewports = String(flags.viewports || '360x800,412x915,768x1024,1280x900').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
          const m = s.match(/^(\d+)x(\d+)$/);
          if (!m) throw new Error('bad viewport ' + s + ' (expected WxH)');
          return { w: Number(m[1]), h: Number(m[2]) };
        });
        const themes = String(flags.themes || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (!themes.length) themes.push('');
        const steps = parseStepsFlag(flags.steps);
        const mask = flags.mask ? String(flags.mask).split(',').map((s) => s.trim()).filter(Boolean) : [];
        manifest = {
          name, url: urlArg, viewports, themes, steps, mask, full: !!flags.full,
          threshold: Number(flags.threshold ?? 0.5), tolerance: Number(flags.tolerance) || 24,
          baselineAt: new Date().toISOString(), files: {},
        };
      } else {
        if (!fs.existsSync(manifestPath)) throw new Error('visual baseline not found for "' + name + '": ' + manifestPath + ' (run "visual baseline --name ' + name + ' --url ...")');
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      }
      ensureDir(vdir);
      const startPage = await getPageState();
      const startBase = startPage.url && startPage.url !== 'about:blank' ? startPage.url : (state.serverUrl || '');
      const origScheme = state.scheme;
      const origViewport = cfg.mode === 'browser' ? { w: cfg.width, h: cfg.height, scale: cfg.scale, mobile: cfg.mobile } : null;
      const results = [];
      const diffs = [];
      const prevRunning = state.runningScenario;
      state.runningScenario = true;
      try {
        for (const vp of manifest.viewports) {
          try {
            await state.cdp.send('Emulation.setDeviceMetricsOverride', {
              width: vp.w, height: vp.h, deviceScaleFactor: origViewport ? origViewport.scale : 1,
              mobile: origViewport ? !!origViewport.mobile : !!cfg.mobile,
            });
          } catch {}
          for (const th of manifest.themes) {
            try { await applyScheme(th || 'auto'); } catch {}
            await sleep(80);
            const key = vp.w + 'x' + vp.h + (th ? '-' + th : '');
            try {
              try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {}
              const url = new URL(manifest.url, startBase || 'http://127.0.0.1/').href;
              await navigateAndWait(url, 160);
              for (const st of (manifest.steps || [])) await handleCommand(st.cmd, st.args, st.flags || {});
              await settle(80);
              if (manifest.mask && manifest.mask.length) { try { await callPage(pageMaskOn, manifest.mask); await sleep(30); } catch {} }
              let shot;
              try { shot = await takeScreenshotData({ full: !!manifest.full }); }
              finally { if (manifest.mask && manifest.mask.length) { try { await callPage(pageMaskOff); } catch {} } }
              const buf = Buffer.from(shot.base64, 'base64');
              if (sub === 'baseline') {
                const f = path.join(vdir, key + '.png');
                fs.writeFileSync(f, buf);
                manifest.files[key] = path.relative(REPO, f);
                results.push({ key, ok: true, file: manifest.files[key], width: shot.width, height: shot.height });
              } else {
                const baseRel = manifest.files[key];
                if (!baseRel) { results.push({ key, ok: false, error: 'no baseline file for ' + key }); diffs.push({ key, error: 'missing baseline' }); continue; }
                const basePath = path.resolve(REPO, baseRel);
                const baseBuf = fs.readFileSync(basePath);
                const cmp = comparePng(buf, baseBuf, { tolerance: manifest.tolerance || 24 });
                const limit = Number(flags.threshold ?? manifest.threshold ?? 0.5);
                const diffPercent = cmp.ratio * 100;
                const ok = cmp.sameSize && diffPercent <= limit;
                let diffFile = '';
                if (!ok && cmp.diffBuf) {
                  ensureDir(SHOTS_DIR);
                  diffFile = path.join(SHOTS_DIR, 'visual-diff-' + safeName + '-' + key + '-' + stamp() + '.png');
                  fs.writeFileSync(diffFile, cmp.diffBuf);
                  diffFile = path.relative(REPO, diffFile);
                }
                const res = { key, ok, diffPercent: Math.round(diffPercent * 1000) / 1000, limit, sameSize: cmp.sameSize, file: baseRel, diffFile: diffFile || undefined };
                results.push(res);
                if (!ok) diffs.push({ key, diffPercent: res.diffPercent, diffFile });
              }
            } catch (e) {
              results.push({ key, ok: false, error: e.message });
              diffs.push({ key, error: e.message });
            }
          }
        }
        if (sub === 'baseline') fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      } finally {
        state.runningScenario = prevRunning;
        try { await applyScheme(origScheme || 'auto'); } catch {}
        try {
          if (origViewport) await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: origViewport.w, height: origViewport.h, deviceScaleFactor: origViewport.scale, mobile: !!origViewport.mobile });
          else await state.cdp.send('Emulation.clearDeviceMetricsOverride');
        } catch {}
      }
      if (sub === 'baseline') {
        const lines = ['Visual baseline: ' + name + ' (' + results.length + ' screenshots) -> ' + path.relative(REPO, vdir)];
        for (const r of results) lines.push('  ' + r.key + ' ' + r.width + 'x' + r.height + ' ' + r.file);
        return { text: lines.join('\n'), data: { kind: 'visual-baseline', name, baseline: true, results, manifestPath: path.relative(REPO, manifestPath) } };
      }
      const failed = diffs.length;
      const report = { kind: 'visual', name, passed: failed === 0, total: results.length, failed, results, manifestPath: path.relative(REPO, manifestPath), finishedAt: new Date().toISOString() };
      const lines = ['Visual check: ' + name + ' — ' + (failed === 0 ? 'PASS' : 'FAIL') + ' (' + (results.length - failed) + '/' + results.length + ' match)'];
      for (const r of results) lines.push('  ' + (r.ok ? '✓' : '✗') + ' ' + r.key + (r.error ? ' — ' + r.error : '') + (r.diffPercent !== undefined ? ' diff=' + r.diffPercent + '% (limit ' + r.limit + '%)' : '') + (r.diffFile ? ' diff: ' + r.diffFile : ''));
      const saved = storeBugReport('visual-' + name, report, lines);
      report.reportPath = saved.reportPath; report.markdownPath = saved.markdownPath;
      lines.push('Report: ' + report.reportPath);
      return { text: lines.join('\n'), data: report };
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
      const shot = await takeScreenshotData({ full: !!flags.full, ref: args[0] || flags.ref || '', nth: flags.nth, annotate: !!flags.annotate });
      return { screenshot: { ...shot, defaultName: 'shot-' + stamp() + '.png' } };
    },
    async screencast(args, flags) {
      await ensureConnected();
      const ms = Math.max(100, Math.min(120000, Number(args[0]) || Number(flags.duration) || 3000));
      const fps = Math.max(1, Math.min(30, Number(flags.fps) || 8));
      const maxW = Math.max(120, Math.min(1280, Number(flags.width) || Math.min(412, cfg.width || 412)));
      const maxH = Math.max(120, Math.min(2400, Number(flags.height) || Math.round(maxW * 3)));
      const out = path.resolve(REPO, args[1] || flags.out || path.join('.aidebug', 'screens', 'screencast-' + stamp() + '.gif'));
      state.screencast = { frames: [], lastT: 0, interval: 1000 / fps };
      try {
        await state.cdp.send('Page.startScreencast', { format: 'png', maxWidth: maxW, maxHeight: maxH, everyNthFrame: 1 });
        await sleep(ms);
        await state.cdp.send('Page.stopScreencast');
      } finally {
        const frames = state.screencast ? state.screencast.frames : [];
        state.screencast = null;
        if (!frames.length) throw new Error('screencast captured no frames');
        const decoded = frames.map((f) => decodePng(Buffer.from(f, 'base64')));
        const w = decoded[0].width, h = decoded[0].height;
        const gifFrames = decoded.filter((d) => d.width === w && d.height === h).map((d) => d.data);
        const delayCs = Math.max(2, Math.round(100 / fps));
        const gif = encodeGif(gifFrames, w, h, delayCs);
        ensureDir(path.dirname(out));
        fs.writeFileSync(out, gif);
        return {
          text: `screencast: ${gifFrames.length} frames ${w}x${h} @${fps}fps -> ${path.relative(REPO, out)} (${gif.length} bytes)`,
          data: { path: path.relative(REPO, out), frames: gifFrames.length, width: w, height: h, fps, bytes: gif.length },
        };
      }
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
      let all = state.issues.slice();
      if (flags['since-mark']) all = all.slice(state.lastMark);
      if (flags.since !== undefined) all = all.slice(Number(flags.since) || 0);
      const list = all.slice(-limit);
      if (flags.clear) { state.issues = []; state.lastMark = 0; }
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
      const auditOpts = { minTap: Number(flags['tap-min']) || 44, checkLinks: !flags['no-links'] };
      const pages = [];
      const prevScheme = state.scheme;
      if (flags['both-themes']) {
        await applyScheme('dark'); await sleep(150);
        const dark = await callPage(pageAudit, auditOpts); dark.theme = 'dark';
        await applyScheme('light'); await sleep(150);
        const light = await callPage(pageAudit, auditOpts); light.theme = 'light';
        await applyScheme(prevScheme || 'auto');
        pages.push(dark, light);
      } else {
        pages.push(await callPage(pageAudit, auditOpts));
      }
      const runtime = state.issues.slice();
      const issues = [];
      for (const p of pages) for (const i of p.issues) issues.push({ ...i, source: 'page', ...(p.theme ? { theme: p.theme } : {}) });
      for (const r of runtime) issues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
      const counts = { error: 0, warn: 0, info: 0, page: pages.reduce((n, p) => n + p.issues.length, 0), runtime: runtime.length };
      for (const i of issues) { if (i.severity === 'error') counts.error++; else if (i.severity === 'warn') counts.warn++; else counts.info++; }
      ensureDir(AUDITS_DIR);
      ensureDir(REPORTS_DIR);
      const base = 'audit-' + stamp();
      const file = path.join(AUDITS_DIR, base + '.json');
      const mdFile = path.join(REPORTS_DIR, base + '.md');
      const report = {
        url: pages[0].url, title: pages[0].title, stats: pages[0].stats,
        themes: pages.map((p) => ({ theme: p.theme || 'current', issues: p.issues.length, stats: p.stats })),
        counts, issues, reportPath: path.relative(REPO, file), markdownPath: path.relative(REPO, mdFile),
      };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      fs.writeFileSync(mdFile, '# ai-debug audit\n\n```\n' + auditText(report) + '\n```\n');
      return { text: auditText(report), data: report };
    },
    async explore(args, flags) {
      await ensureConnected();
      const maxPages = Number(flags['max-pages'] ?? args[0] ?? 12) || 12;
      const startUrl = (await getPageState()).url;
      let origin;
      try { origin = new URL(startUrl).origin; } catch { throw new Error('explore: current page has no http(s) URL'); }
      const auditOpts = { minTap: Number(flags['tap-min']) || 44, checkLinks: !!flags.links };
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
          const checks = await callPage(pageAudit, auditOpts);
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
          pages.push({ url: info.url, title: info.title, bodyClass: info.bodyClass, counts, issues, links: links.map((l) => l.href), screenshot: shot, stats: checks.stats });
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
      ensureDir(REPORTS_DIR);
      const base = 'explore-' + stamp();
      const file = path.join(AUDITS_DIR, base + '.json');
      const mdFile = path.join(REPORTS_DIR, base + '.md');
      const report = { startUrl, pages, totals, reportPath: path.relative(REPO, file), markdownPath: path.relative(REPO, mdFile) };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      const lines = ['Explore: ' + startUrl + ' (' + pages.length + ' pages, ' + totals.error + ' errors, ' + totals.warn + ' warnings)'];
      const md = ['# ai-debug explore: ' + startUrl, '', `Pages: ${pages.length} · errors: ${totals.error} · warnings: ${totals.warn}`, ''];
      for (const p of pages) {
        lines.push((p.error ? '✗ ' : (p.counts.error ? '✗ ' : '✓ ')) + p.url + (p.title ? ' "' + p.title + '"' : '') + ' — ' + p.counts.error + 'E/' + p.counts.warn + 'W' + (p.screenshot ? ' · ' + p.screenshot : ''));
        for (const i of p.issues.filter((x) => x.severity === 'error').slice(0, 3)) lines.push('    ' + issueLine({ level: 'error', kind: i.type, text: i.message, url: i.locator && /^https?:/.test(i.locator) ? i.locator : '' }));
        md.push('## ' + p.url + (p.title ? ' — ' + p.title : ''), '', `${p.counts.error} errors, ${p.counts.warn} warnings${p.screenshot ? ', screenshot: ' + p.screenshot : ''}`, '');
        for (const i of p.issues.slice(0, 12)) md.push('- **' + i.severity + '** [' + i.type + '] ' + i.message + (i.locator ? ' — ' + i.locator : ''));
        md.push('');
      }
      fs.writeFileSync(mdFile, md.join('\n'));
      lines.push('Report: ' + report.reportPath);
      return { text: lines.join('\n'), data: report };
    },
  };

  handlers.tapcoords = handlers.tap;
  handlers.tap_coords = handlers.tap;
  handlers.navigate = handlers.goto;
  handlers.scrollto_ref = handlers.scrollto;
  handlers['expect-budget'] = handlers['expect-perf'];
  handlers.smooth = handlers.fps;
  handlers['expect-gone'] = handlers['expect-hidden'];

  async function handleCommand(cmd, args, flags) {
    args = args || [];
    flags = flags || {};
    if (cfg.mode === 'adb') {
      const fn = adbHandlers[cmd];
      if (!fn) throw new Error('command "' + cmd + '" is not available in ADB-only mode; available: snapshot/ui, click, tap, swipe, text, fill, press, back, home, screenshot, logcat, status');
      return fn(args, flags);
    }
    await ensureConnected(5000);
    const fn = handlers[cmd];
    if (!fn) throw new Error('unknown command: ' + cmd + ' (run with --help)');
    if (state.recorder && !state.runningScenario) recordStep(cmd, args, flags);
    if (cmd.startsWith('expect-') && cmd !== 'expect-eventually' && Number(flags.timeout) > 0) {
      const deadline = Date.now() + Number(flags.timeout);
      const interval = Number(flags.interval) || 100;
      let lastErr;
      while (true) {
        try { return await fn(args, flags); }
        catch (e) { lastErr = e; }
        if (Date.now() >= deadline) throw lastErr;
        await sleep(Math.min(interval, Math.max(0, deadline - Date.now())));
      }
    }
    return fn(args, flags);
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
    } else if (cfg.mode === 'adb') {
      state.cdpBase = '';
      state.connected = false;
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
    scheme: flags.dark ? 'dark' : (flags.scheme || ''),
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
  const uniq = [];
  let socket = '';
  const unix = run(['shell', 'cat /proc/net/unix 2>/dev/null']).stdout;
  for (const line of unix.split(/\r?\n/)) {
    const m = line.match(/(@?[\w./-]*devtools_remote[\w.-]*)\s*$/);
    if (m) uniq.push(m[1].replace(/^@/, ''));
  }
  for (const n of uniq) if (!socket && ((n.endsWith('_' + pid) && n.includes('webview')) || n.endsWith('_' + pid) || n.includes('webview'))) socket = n;
  if (!socket) socket = 'webview_devtools_remote_' + pid;
  const adbInfo = { adb, serial, pkg, forwardPort: 0, socket, pid: Number(pid) || 0 };

  const attachAdbOnly = async (reason) => {
    run(['forward', '--remove', 'tcp:' + fwdPort]);
    const acfg = { mode: 'adb', width: 0, height: 0, scale: 1, mobile: true, touch: true, app: false, standalone: false, tauri: false, adb: adbInfo };
    const dpid2 = spawnDaemon(acfg);
    try {
      const s = await waitForReady(15000);
      s.adb = adbInfo;
      writeJsonAtomic(SESSION_FILE, s);
      console.log('ai-debug: ' + reason);
      console.log('ai-debug: attached to ' + serial + ' ' + pkg + ' in ADB-only mode');
      console.log('available: snapshot/ui, click, tap, swipe, text, fill, press, back, home, screenshot, logcat, status');
      if (!hadMarker) console.log('hint: rebuild the APK via "Build Android APK" workflow to enable full WebView CDP (snapshot/audit/run)');
      console.log('next: node tools/ai-debug.mjs snapshot');
    } catch (e) {
      if (isAlive(dpid2)) killTree(dpid2);
      removeSession();
      fatal(e.message);
    }
  };

  run(['forward', '--remove', 'tcp:' + fwdPort]);
  const fwd = run(['forward', 'tcp:' + fwdPort, 'localabstract:' + socket]);
  if (fwd.status !== 0) {
    await attachAdbOnly('adb forward failed: ' + (fwd.stderr || fwd.stdout).trim() + ' (socket ' + socket + ')');
    return;
  }
  const cdpUrl = 'http://127.0.0.1:' + fwdPort;
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await httpJson(cdpUrl + '/json/list', {}, 1500); break; } catch { await sleep(250); }
  }
  if (!targets || !Array.isArray(targets) || !targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) {
    await attachAdbOnly('WebView debug target not found (tried socket ' + socket + '). ' +
      'The installed APK may lack tools/patch_android_webview_debug.py or the app is not foreground.');
    return;
  }
  const cfg = {
    mode: 'android', cdpUrl, width: 0, height: 0, scale: 1, mobile: true, touch: true,
    app: false, standalone: false, tauri: false,
    adb: { ...adbInfo, forwardPort: fwdPort },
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

async function cmdDoctor(args, flags) {
  const checks = [];
  const add = (status, name, detail) => checks.push({ status, name, detail });
  const nodeMajor = Number((process.versions.node || '0').split('.')[0]);
  add(nodeMajor >= 22 ? 'OK' : 'FAIL', 'node', process.version + ' (need >=22)');
  add(typeof WebSocket === 'function' && typeof fetch === 'function' ? 'OK' : 'FAIL', 'websocket/fetch', typeof WebSocket === 'function' ? 'built-in WebSocket + fetch available' : 'missing built-in WebSocket/fetch');
  const chrome = findChrome(flags.chrome);
  add(chrome ? 'OK' : 'FAIL', 'chrome', chrome || 'not found (set CHROME_PATH or pass --chrome)');
  try { ensureDir(STATE_DIR); fs.accessSync(STATE_DIR, fs.constants.W_OK); add('OK', 'state dir', STATE_DIR); } catch (e) { add('FAIL', 'state dir', STATE_DIR + ': ' + e.message); }
  const androidRequired = !!flags.android;
  let adb = flags.adb || process.env.ADB || 'adb';
  if (!flags.adb && process.env.ADB === undefined) {
    const winAdb = 'D:\\GitHub\\_tools\\Android\\Sdk\\platform-tools\\adb.exe';
    if (process.platform === 'win32' && fs.existsSync(winAdb)) adb = winAdb;
  }
  const av = adbRun(adb, '', ['version']);
  if (av.status === 0) {
    add('OK', 'adb', (av.stdout.split(/\r?\n/)[0] || 'adb') + ' (' + adb + ')');
    const devOut = adbRun(adb, '', ['devices']);
    const devices = devOut.stdout.split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2 && p[1] === 'device').map((p) => p[0]);
    add(devices.length ? 'OK' : (androidRequired ? 'FAIL' : 'WARN'), 'devices', devices.length ? devices.join(', ') : 'no connected devices (USB debugging + unlock needed)');
    const serial = flags.serial || devices[0];
    if (serial && devices.includes(serial)) {
      const pkg = flags.pkg || 'by.blank';
      const run = (a) => adbRun(adb, serial, a);
      const pp = run(['shell', 'pm', 'path', pkg]).stdout.trim();
      add(pp ? 'OK' : 'FAIL', 'package', pp ? pkg + ' installed on ' + serial : pkg + ' not installed on ' + serial);
      const marker = `/sdcard/Android/data/${pkg}/files/webview_debug`;
      const hasMarker = run(['shell', `[ -f '${marker}' ] && echo 1 || echo 0`]).stdout.trim() === '1';
      add(hasMarker ? 'OK' : 'WARN', 'debug marker', hasMarker ? marker : marker + ' missing (created by "android")');
      const pid = run(['shell', 'pidof ' + pkg]).stdout.trim().split(/\s+/)[0] || '';
      add(pid ? 'OK' : 'WARN', 'app process', pid ? 'pid ' + pid : 'not running');
      const unix = run(['shell', 'cat /proc/net/unix 2>/dev/null']).stdout;
      const socks = Array.from(new Set((unix.match(/@?[\w./-]*devtools_remote[\w.-]*/g) || []).map((s) => s.replace(/^@/, ''))));
      add(socks.length ? 'OK' : 'WARN', 'webview socket', socks.length ? socks.join(', ') : 'not found (APK without WebView debug patch or app not foreground)');
      const fw = run(['forward', '--list']).stdout.trim();
      if (fw) add('OK', 'adb forwards', fw.split(/\r?\n/).map((s) => s.trim()).join('; '));
    }
  } else {
    add(androidRequired ? 'FAIL' : 'WARN', 'adb', 'not found (' + adb + '); needed only for Android');
  }
  const session = readSession();
  if (session && session.status === 'ready') {
    try {
      const res = await httpJson(`http://127.0.0.1:${session.port}/cmd`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-aidebug-token': session.token },
        body: JSON.stringify({ cmd: 'status', args: [], flags: {} }),
      }, 3000);
      add(res.ok ? 'OK' : 'WARN', 'session', summarizeText(res.result && res.result.text) || session.mode);
    } catch (e) {
      add('WARN', 'session', 'stale session file (' + e.message + '); run stop');
    }
  } else {
    add('OK', 'session', 'none active');
  }
  const fails = checks.filter((c) => c.status === 'FAIL').length;
  if (flags.json) console.log(JSON.stringify({ checks, fails }, null, 2));
  else {
    for (const c of checks) console.log(c.status.padEnd(4) + ' ' + c.name.padEnd(18) + ' ' + c.detail);
    console.log(fails ? 'doctor: ' + fails + ' failure(s)' : 'doctor: OK');
  }
  if (fails) process.exitCode = 1;
}

function tokenizeStepCli(s) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
  return out;
}

function cmdExportPlaywright(args, flags) {
  if (!args.length) fatal('export-playwright: pass scenario JSON file');
  const file = path.resolve(process.cwd(), args[0]);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fatal('cannot read scenario: ' + e.message); }
  const scenario = Array.isArray(doc) ? { name: path.basename(file, '.json'), steps: doc } : doc;
  const name = String(scenario.name || path.basename(file, '.json'));
  const out = flags.out
    ? path.resolve(process.cwd(), String(flags.out))
    : path.resolve(process.cwd(), '.aidebug', 'playwright-' + name.replace(/[^\w.-]+/g, '_') + '.spec.mjs');
  const normStep = (st) => {
    if (typeof st === 'string') { const p = parseArgv(tokenizeStepCli(st)); return { cmd: p.args.shift(), args: p.args, flags: p.flags }; }
    if (Array.isArray(st)) return { cmd: String(st[0]), args: st.slice(1).map(String), flags: {} };
    return { cmd: String(st.cmd), args: (st.args || []).map((x) => typeof x === 'string' ? x : JSON.stringify(x)), flags: st.flags || {} };
  };
  const stepLines = [];
  for (let i = 0; i < (scenario.steps || []).length; i++) {
    const st = normStep(scenario.steps[i]);
    const a = st.args || [], f = st.flags || {}, c = st.cmd;
    const q = (v) => JSON.stringify(String(v));
    let code = '';
    if (c === 'goto' || c === 'navigate') code = `await page.goto(new URL(${q(a[0])}, BASE_URL).href);`;
    else if (c === 'reload') code = 'await page.reload();';
    else if (c === 'back') code = 'await page.goBack();';
    else if (c === 'click') {
      code = `await clickLocator(page, ${q(a[0])}).click();`;
      if (f.touch) code = `await clickLocator(page, ${q(a[0])}).tap();`;
      if (f.wait) code += ` await page.waitForTimeout(${Number(f.wait) || 0});`;
    } else if (c === 'fill') code = `await fieldLocator(page, ${q(a[0])}).fill(${q(a[1])});`;
    else if (c === 'press') code = `await page.keyboard.press(${q(a[0])});`;
    else if (c === 'focus') code = `await clickLocator(page, ${q(a[0])}).focus();`;
    else if (c === 'wait') code = `await page.waitForTimeout(${Number(a[0]) || 0});`;
    else if (c === 'wait-idle') code = "await page.waitForLoadState('networkidle');";
    else if (c === 'wait-for') code = `await clickLocator(page, ${q(a[0])}).waitFor({ state: 'visible', timeout: ${Number(f.timeout) || 5000} });`;
    else if (c === 'scroll') {
      if (a[0] === 'top') code = 'await page.evaluate(() => window.scrollTo(0, 0));';
      else if (a[0] === 'bottom') code = 'await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));';
      else if (a[0] === 'to' || a[0] === 'to=') code = `await clickLocator(page, ${q(a[1])}).scrollIntoViewIfNeeded();`;
      else code = `await page.evaluate(() => window.scrollBy(${Number(a[0]) || 0}, ${Number(a[1]) || 0}));`;
    } else if (c === 'scrollto') code = `await clickLocator(page, ${q(a[0])}).scrollIntoViewIfNeeded();`;
    else if (c === 'eval') code = `await page.evaluate(${q(a.join(' '))});`;
    else if (c === 'storage') {
      const sub = a[0] || 'dump';
      const store = f.session ? 'sessionStorage' : 'localStorage';
      if (sub === 'clear') code = a[1] === 'all' ? 'await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} });' : `await page.evaluate(() => { try { ${store}.clear(); } catch (e) {} });`;
      else if (sub === 'set') code = `await page.evaluate(([k, v]) => ${store}.setItem(k, v), [${q(a[1])}, ${q(a.slice(2).join(' '))}]);`;
      else if (sub === 'remove') code = `await page.evaluate((k) => ${store}.removeItem(k), ${q(a[1])});`;
      else throw new Error('export-playwright: storage ' + sub + ' is not supported; use clear/set/remove');
    } else if (c === 'expect-visible') code = `await expect(clickLocator(page, ${q(a[0])})).toBeVisible();`;
    else if (c === 'expect-hidden') code = `await expect(clickLocator(page, ${q(a[0])})).toBeHidden();`;
    else if (c === 'expect-checked') code = `await expect(checkLocator(page, ${q(a[0])})).toBeChecked();`;
    else if (c === 'expect-unchecked') code = `await expect(checkLocator(page, ${q(a[0])})).not.toBeChecked();`;
    else if (c === 'expect-count') code = `await expect(page.locator(${q(a[0])})).toHaveCount(${Number(a[1] !== undefined ? a[1] : f.equals) || 0});`;
    else if (c === 'expect-no-errors') code = 'expect(errors).toEqual([]);';
    else if (c === 'expect-url') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || a[0]);
      if (f.exact || typeof f.equals === 'string') code = `expect(page.url()).toBe(${q(exp)});`;
      else if (f.regex || typeof f.regex === 'string') code = `expect(page.url()).toMatch(new RegExp(${q(exp)}));`;
      else code = `expect(page.url()).toContain(${q(exp)});`;
    } else if (c === 'expect-text') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || f.exact);
      if (f.exact === true || typeof f.equals === 'string') code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toBe(${q(exp)});`;
      else if (f.regex === true || typeof f.regex === 'string') code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toMatch(new RegExp(${q(exp)}));`;
      else code = `expect(await clickLocator(page, ${q(a[0])}).innerText()).toContain(${q(exp)});`;
    } else if (c === 'expect-value') {
      let exp = a.length >= 2 ? a[1] : (f.equals || f.contains || f.regex || f.exact);
      if (f.contains === true || typeof f.contains === 'string') code = `expect(await fieldLocator(page, ${q(a[0])}).inputValue()).toContain(${q(exp)});`;
      else if (f.regex === true || typeof f.regex === 'string') code = `expect(await fieldLocator(page, ${q(a[0])}).inputValue()).toMatch(new RegExp(${q(exp)}));`;
      else code = `await expect(fieldLocator(page, ${q(a[0])})).toHaveValue(${q(exp)});`;
    } else if (c === 'screenshot') {
      const pth = a[0] ? a[0] : '.aidebug/screens/pw-' + (i + 1) + '.png';
      code = `await page.screenshot({ path: ${q(pth)}${f.full ? ', fullPage: true' : ''} });`;
    } else {
      throw new Error('export-playwright: unsupported step #' + (i + 1) + ': ' + c);
    }
    stepLines.push('  ' + code);
  }
  const js = `// Generated by ai-debug export-playwright from tools/ai-scenarios/${path.basename(file)}
// Run: npx playwright test ${path.basename(out)}  (BASE_URL defaults to http://127.0.0.1:4173)
import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:4173';

function targetParts(target) {
  const t = String(target || '');
  if (/^e\\d+$/.test(t)) throw new Error('runtime ref cannot be used in Playwright: ' + t);
  if (t.startsWith('css=')) return { sel: t.slice(4), text: '' };
  if (t.startsWith('text=')) return { sel: '', text: t.slice(5) };
  if (/^(#|\\.|\\[)/.test(t) || t.includes('>')) return { sel: t, text: '' };
  return { sel: '', text: t };
}
function clickLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.getByText(p.text, { exact: false }).first();
}
function fieldLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.getByLabel(p.text, { exact: false }).or(page.getByPlaceholder(p.text, { exact: false })).first();
}
function checkLocator(page, target) {
  const p = targetParts(target);
  return p.sel ? page.locator(p.sel).first() : page.locator('label', { hasText: p.text }).first().locator('input').first();
}

test(${JSON.stringify(name)}, async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
${scenario.url ? '  await page.goto(new URL(' + JSON.stringify(String(scenario.url)) + ', BASE_URL).href);\n' : ''}${stepLines.join('\n')}
});
`;
  ensureDir(path.dirname(out));
  fs.writeFileSync(out, js);
  if (flags.json) console.log(JSON.stringify({ path: out, steps: stepLines.length }, null, 2));
  else console.log('Playwright spec: ' + out + ' (' + stepLines.length + ' steps)');
}

function cliJsonCall(cmd, args = [], flags = {}) {
  const argv = [__filename, cmd, ...args.map(String)];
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
          serverInfo: { name: 'ai-debug', version: '1.2.0' },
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

function help() {
  console.log(`ai-debug - inspect/control/audit web apps and Android WebView via CDP

Usage:
  node tools/ai-debug.mjs <command> [args] [--flags]

Sessions:
  start [--app] [--desktop] [--headed] [--url URL] [--root DIR] [--chrome PATH]
        [--width N --height N --scale N] [--standalone] [--tauri] [--dark|--scheme dark]
                                serve repo + launch headless Chrome (default mobile 412x915)
                                --app = mobile + standalone PWA emulation (body.is-app)
  android [--serial S] [--pkg by.blank] [--port 9223] [--adb PATH] [--no-launch]
                                create webview_debug marker, launch app, adb forward, attach CDP
                                falls back to ADB-only mode if WebView debugging is unavailable
  doctor [--android] [--json]  check Node, Chrome, adb, device, package, marker, socket, session
  stop                          stop session (daemon, Chrome, adb forward)
  status                        connection, page, viewport, emulation, runtime issue counts

Inspection:
  snapshot [--full] [--limit N] [--offset N] [--max-text N] [--filter TEXT]
           [--within eN] [--role checkbox] [--in-view]
                                compact numbered UI map with stable refs (e1, e2, ...)
  find <text>                   filtered snapshot
  inspect <target>              computed styles, aria, hit-test/blocker, event listeners, locator
  outline <target>              one-line element summary
  locator <target>              best unique CSS selector for element
  screenshot [path] [--full] [--ref eN] [--annotate] [--compare baseline.png [--threshold 0.5]]
  screencast [ms] [out.gif] [--fps 8] [--width 412]   record animated GIF of the page
  eval <js>                     evaluate JavaScript in the page
  storage [dump|get K|set K V|remove K|clear [session|all]] [--session]
  cookies [dump|clear|set name value ...]             CDP cookies (Secure/HttpOnly/SameSite)
  pwa [dump|clear-caches|unregister|offline-reload]   SW, Cache Storage, IndexedDB, offline reload
  appstate save [name] | restore <name> [--reload] | diff <a|current> <b|current>
  errors [--limit N] [--clear] [--since N] [--since-mark]
  logs [--level error|warn|info|log] [--limit N] [--clear]
  network [--failed] [--limit N] [--clear] | har [path] | ws [--limit N] [--clear]
  logcat [--limit N] [--level E|W|I] [--grep TEXT] [--clear]   Android only

Environment emulation:
  scheme <dark|light|auto>      prefers-color-scheme emulation
  media <feature> <value|off>   prefers-reduced-motion, forced-colors, prefers-contrast, ...
  vision <off|deuteranopia|protanopia|tritanopia|achromatopsia|blurredVision|reducedContrast>
  zoom <percent> | zoom reset   reflow/zoom emulation (changes CSS viewport)
  offline <on|off> | throttle <off|slow|3g|4g> | block <pattern...> | block --clear
  mock <pattern> [--status N --body TEXT --body-file F --content-type T --delay-ms N --fail]
  mock off                      Fetch mock/fault injection for requests

Actions (refs are stable until navigation/reload):
  click <eN|css=...|text=...|text> [--nth N] [--touch] [--snap] [--wait MS]
  tap <x> <y> [--touch] | swipe <x1> <y1> <x2> <y2> [ms]   (swipe: adb-only mode)
  fill <eN|css=...> <text> [--append] | text <text> (adb-only)
  press <Enter|Tab|Escape|ArrowDown|...|char>
  scroll [<dy> | <dx> <dy> | top | bottom | to <ref>] | scrollto <ref>
  wait <ms> | wait-for <ref|text> [--timeout MS] | wait-idle [--timeout MS] [--idle MS]
  focus <ref|selector|text>
  goto <url|path> | reload | back
  targets | use <target-id|substr>                switch CDP page target/tab
  mark                                          remember current issue position

Assertions (exit 1 on failure; usable in scenarios; add --timeout MS to retry any expect-*):
  expect-visible <target> | expect-hidden <target> | expect-gone <target>
  expect-text <target> <text> [--exact|--regex|--contains TEXT|--equals TEXT]
  expect-value <target> <value> [--contains]
  expect-checked <target> | expect-unchecked <target>
  expect-url <url|substring> [--exact|--regex] | expect-count <selector> <n>
  expect-attr <target> <attr> [value] | expect-storage <key> [value] [--session]
  expect-change | expect-stable          compare against preceding change-mark
  change-mark                             remember DOM/inputs/URL/storage signature
  expect-eventually <expect-command> ... [--timeout MS]
  expect-request <substr|/regex/> [--method M --status N --min-status N --count N]
  expect-no-failed-requests | expect-no-errors [--strict]

Scenarios:
  run <scenario.json> [--keep-going] [--no-shot] [--junit] [--json]
                                steps = commands or assertions; writes JSON + markdown + optional JUnit
  record on [path] | record off record actions/assertions into a scenario JSON

Automated checks:
  audit [--tap-min 44] [--both-themes] [--no-links] [--json]
                                broken/lazy images, broken links, overflow, clipped text,
                                tiny targets, unlabeled/not-focusable controls, contrast, duplicate ids, runtime errors
  explore [--max-pages 12] [--shots] [--links] [--json]   crawl same-origin links, audit each page
  a11y [selector] [--tags wcag2a,wcag2aa] [--strict] [--no-ax] [--save base.json] [--compare base.json]
                                axe-core WCAG + AX tree audit, baseline diff
  tab-order [steps] [--shots]   keyboard Tab traversal + focus screenshots
  security [--strict]           mixed content, CSP headers/meta, cookie flags, target=_blank noopener
  visual baseline --name NAME --url PATH [--viewports 360x800,412x915] [--themes light,dark]
                  [--steps "wait 800; click #themeToggle"] [--mask "sel1,sel2"] [--full]
  visual check --name NAME [--threshold 0.5]             compare screenshots with saved baseline (PNG diff)

Bug tester:
  bugtest crawl [--max-pages 12] [--shots] [--links] [--strict] [--allowlist FILE]
                                crawl pages (with scroll-through), audit + invariants, known-bug filtering
  bugtest fuzz [--seed N] [--steps 50] [--coverage] [--strict] [--avoid REGEX]
               [--viewports WxH,...] [--themes light,dark] [--corpus [DIR]] [--allowlist FILE]
                                seeded monkey: clicks/typing/keys; runtime errors, dead controls,
                                overlay-covered clicks; repro scenarios + HTML/md/json report
  bugtest props <file.json> [--max-cases N] [--sample --seed N] [--keep-going]
                                property-based cases (cases/dimensions + templated steps + invariants)
  props <file.json>             alias for bugtest props
  bugtest minimize [report] [bugId] [--max-runs N] [--out file]
                                delta-debug a bug repro to minimal steps; saves runnable scenario
  bugtest compare <old.json> [new.json] [--known FILE]    new / fixed / persisted / known bugs
  bugtest report [file]         show latest (or given) bug report from .aidebug/bugs

Integration:
  mcp                           stdio MCP server exposing ai-debug tools to AI clients
  export-playwright <scenario.json> [--out file]   generate @playwright/test spec (optional cross-browser adapter)

Performance / optimization:
  perf [--save baseline.json] [--compare baseline.json [--threshold 25]]
                                FCP/LCP/CLS, long tasks, main-thread/script/layout/style time,
                                JS heap, DOM nodes/listeners, resource weight; saves/compares baseline
  expect-perf [--max-load-ms N] [--max-lcp-ms N] [--max-cls N] [--max-longtask-ms N]
              [--max-longtask-count N] [--max-script-ms N] [--max-heap-mb N]
              [--max-nodes N] [--max-requests N] [--max-transfer-kb N] [--json]
                                budget assertions for scenarios (alias expect-budget)
  profile [start|stop [path]|<ms> [path]] [--top N] [--interval US]
                                CPU profile (.cpuprofile) + top functions by self time
  trace [start|stop [path]|<ms> [path]] [--categories A,B]
                                Chrome trace JSON (open in DevTools Performance)
  coverage start | coverage stop [path]
                                unused JS/CSS bytes (Profiler precise coverage + CSS rule usage)
  waterfall [--limit N] [--sort duration|size|start]   resource waterfall/top slowest/largest
  memory [--gc]                 JS heap used/total + DOM nodes/listeners/elements
  fps [ms]                      rAF frame rate, frame time p95/max, janky frames (alias smooth)
  device-perf [--json]          Android only: PSS, CPU%, battery/temp, gfxinfo frames/jank/percentiles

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
    console.log('ai-debug 1.2.0');
    process.exit(0);
  }
  const { args, flags } = parseArgv(argv);
  const cmd = args.shift();
  try {
    if (cmd === 'start') await cmdStart(args, flags);
    else if (cmd === 'stop') await stopSession();
    else if (cmd === 'android') await cmdAndroid(args, flags);
    else if (cmd === 'doctor') await cmdDoctor(args, flags);
    else if (cmd === 'export-playwright') cmdExportPlaywright(args, flags);
    else if (cmd === 'mcp') await runMcpServer();
    else await callDaemon(cmd, args, flags);
  } catch (e) {
    fatal(e && e.message ? e.message : String(e));
  }
}
