/* ai-debug: paths, flags, session helpers and other small utilities. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const HERE = path.dirname(__filename);
const REPO = path.resolve(HERE, '..', '..');
const ENTRY = path.join(HERE, 'index.mjs');
const STATE_DIR = path.join(REPO, '.aidebug');
const SESSION_FILE = path.join(STATE_DIR, 'session.json');
const LOG_FILE = path.join(STATE_DIR, 'daemon.log');
const SHOTS_DIR = path.join(STATE_DIR, 'screens');
const AUDITS_DIR = path.join(STATE_DIR, 'audits');
const REPORTS_DIR = path.join(STATE_DIR, 'reports');
const BUGS_DIR = path.join(STATE_DIR, 'bugs');
const VISUAL_DIR = path.join(REPO, 'tools', 'ai-baselines', 'visual');

const BOOL_FLAGS = new Set([
  'json', 'full', 'snap', 'touch', 'clear', 'failed', 'headed', 'mobile', 'desktop',
  'app', 'standalone', 'tauri', 'shots', 'no-shot', 'no-launch', 'restart', 'no-restart',
  'all', 'help', 'version', 'quiet', 'append', 'no-sandbox',
  'exact', 'regex', 'annotate', 'strict', 'keep-going', 'both-themes', 'since-mark',
  'in-view', 'links', 'no-links', 'junit', 'dark', 'android', 'announce',
  'coverage', 'gc', 'sample', 'no-nav', 'secure', 'http-only', 'reload', 'no-ax',
  'fresh', 'allow-destructive', 'no-isolate',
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

function summarizeText(t) {
  if (!t) return '';
  const line = String(t).split(/\r?\n/)[0];
  return trunc(line, 300);
}

export { REPO, ENTRY, STATE_DIR, SESSION_FILE, LOG_FILE, SHOTS_DIR, AUDITS_DIR, REPORTS_DIR, BUGS_DIR, VISUAL_DIR, BOOL_FLAGS, sleep, stamp, trunc, makeRng, parseArgv, fatal, ensureDir, writeJsonAtomic, readSession, removeSession, cleanupProfiles, isAlive, killTree, httpJson, summarizeText };
