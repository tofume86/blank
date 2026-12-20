/* doctor: check Node, Chrome, adb, device, package, marker and session. */
import fs from 'node:fs';
import { findChrome } from './cdp.mjs';
import { ensureDir, STATE_DIR, readSession, httpJson, summarizeText } from './util.mjs';
import { adbRun } from './session.mjs';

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
      add(pp ? 'OK' : (androidRequired ? 'FAIL' : 'WARN'), 'package', pp ? pkg + ' installed on ' + serial : pkg + ' not installed on ' + serial);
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

export { cmdDoctor };
