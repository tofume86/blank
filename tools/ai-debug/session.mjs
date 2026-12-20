/* CLI session commands: start, android, and daemon process management. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { REPO, ENTRY, STATE_DIR, SESSION_FILE, LOG_FILE, sleep, fatal, ensureDir, writeJsonAtomic, readSession, removeSession, cleanupProfiles, isAlive, killTree, httpJson } from './util.mjs';

function spawnDaemon(cfg) {
  ensureDir(STATE_DIR);
  const cfgPath = path.join(STATE_DIR, 'daemon-config-' + Date.now() + '.json');
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const logFd = fs.openSync(LOG_FILE, 'a');
  const child = spawn(process.execPath, [ENTRY, '__daemon', cfgPath], {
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
    console.log('next: node tools/ai-debug/index.mjs snapshot');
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
      console.log('next: node tools/ai-debug/index.mjs snapshot');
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
    console.log('next: node tools/ai-debug/index.mjs snapshot');
  } catch (e) {
    if (isAlive(dpid)) killTree(dpid);
    run(['forward', '--remove', 'tcp:' + fwdPort]);
    removeSession();
    fatal(e.message);
  }
}

export { spawnDaemon, waitForReady, stopExistingQuietly, cmdStart, adbRun, cmdAndroid };
