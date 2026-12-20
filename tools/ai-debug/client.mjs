/* Daemon client: sends commands to the running session over localhost. */
import fs from 'node:fs';
import path from 'node:path';
import { SHOTS_DIR, sleep, stamp, fatal, ensureDir, readSession, removeSession, cleanupProfiles, isAlive, killTree, httpJson } from './util.mjs';
import { comparePng } from './png.mjs';

async function callDaemon(cmd, args, flags, timeoutMs = 120000) {
  const session = readSession();
  if (!session || session.status !== 'ready') {
    fatal('no active session; run "node tools/ai-debug/index.mjs start --app" (or "android --serial ...") first');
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

export { callDaemon, stopSession };
