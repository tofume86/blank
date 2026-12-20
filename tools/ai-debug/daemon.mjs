/* Daemon: one long-lived process per session. It keeps the CDP connection,
   records console/network events, runs scenarios/checks and serves commands. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { REPO, STATE_DIR, SESSION_FILE, LOG_FILE, SHOTS_DIR, AUDITS_DIR, REPORTS_DIR, BUGS_DIR, VISUAL_DIR, sleep, stamp, trunc, makeRng, parseArgv, ensureDir, writeJsonAtomic, removeSession, killTree, httpJson } from './util.mjs';
import { decodePng, comparePng, encodeGif } from './png.mjs';
import { startStaticServer, launchChrome, waitForTarget, CDP } from './cdp.mjs';
import { normText, fmtConsoleArg, pageSnapshot, pageResolve, pageTargetInfo, pageFocus, pageFillVerify, pageScroll, pageState, pageLinks, pageTargetRect, pageExpectInfo, pageAttrInfo, pageExists, pageStorageOp, pagePwaInfo, pageRestoreStorage, pageFocusOnly, pageOverlayOn, pageOverlayOff, pageSignature, pageInvariants, pageAxeRun, pageInspect, pageFocusedInfo, pageMaskOn, pageMaskOff, pageScrollThrough, pageSecurityChecks, pagePerfData, pageFps, pageAudit, formatSnapshotText } from './page.mjs';
import { loadAllowlist, filterAllowlisted } from './allowlist.mjs';
import { buildAvoidRegex } from './safety.mjs';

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

  /* Device safety: destructive checks must not leave a real phone with
     cleared drafts. Snapshot localStorage/sessionStorage before the run and
     restore it in finally (used by bugtest fuzz and visual on Android). */
  async function readStorageSnapshot() {
    try {
      return await evaluate('JSON.stringify({local:Object.fromEntries(Object.entries(localStorage)),session:Object.fromEntries(Object.entries(sessionStorage))})');
    } catch { return null; }
  }

  async function restoreStorageSnapshot(snapshot) {
    if (!snapshot) return;
    try {
      await evaluate(`(() => {
        const snap = ${snapshot};
        try { localStorage.clear(); for (const [k, v] of Object.entries(snap.local || {})) localStorage.setItem(k, v); } catch (e) {}
        try { sessionStorage.clear(); for (const [k, v] of Object.entries(snap.session || {})) sessionStorage.setItem(k, v); } catch (e) {}
      })()`);
    } catch {}
  }

  /* На Android страница сама пишет черновик при pagehide/автосохранении.
     Поэтому сначала уходим на нейтральную страницу (index.html), затем
     восстанавливаем снимок и возвращаемся — иначе старое состояние
     страницы перезапишет восстановленные ключи. */
  async function restoreStorageSafely(snapshot, returnUrl) {
    if (!snapshot) return false;
    const base = returnUrl || state.currentUrl || state.serverUrl || 'http://127.0.0.1/';
    let neutral = '';
    try { neutral = new URL('index.html', base).href; } catch {}
    if (neutral) {
      try { await navigateAndWait(neutral, 150); } catch {}
    }
    await restoreStorageSnapshot(snapshot);
    if (returnUrl) {
      try { await navigateAndWait(returnUrl, 100); } catch {}
    }
    return true;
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
    const isDevice = cfg.mode !== 'browser';
    /* WebView на Android не отвечает на Page.captureScreenshot с
       fromSurface:true (таймаут). С fromSurface:false снимок приходит быстро
       и содержит только область WebView без системных панелей. */
    let params = { format: 'png', fromSurface: !isDevice };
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
      res = await state.cdp.send('Page.captureScreenshot', params, isDevice ? 12000 : 30000);
    } catch (error) {
      if (isDevice && !opts.ref && !opts.annotate) {
        try {
          const r = adbExec(['exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 20000 });
          const fallback = r && Buffer.isBuffer(r.stdout) ? r.stdout : null;
          if (fallback && fallback.length >= 24 && fallback.readUInt32BE(0) === 0x89504e47) {
            res = { data: fallback.toString('base64') };
          } else {
            throw error;
          }
        } catch (adbError) {
          throw error;
        }
      } else {
        throw error;
      }
    } finally {
      if (opts.annotate) { try { await callPage(pageOverlayOff); } catch {} }
    }
    if (!res || typeof res.data !== 'string' || !res.data) throw new Error('empty screenshot');
    const buf = Buffer.from(res.data, 'base64');
    if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('broken PNG screenshot');
    // PNG IHDR width/height (bytes 16..23)
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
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
    if (c.allowlisted) lines.push(`Allowlisted (known/accepted): ${c.allowlisted}`);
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
    /* Never click destructive controls by default, even if --avoid is passed:
       it extends the default list. --allow-destructive lifts that guard. */
    const avoidRe = buildAvoidRegex(flags);
    const isDevice = cfg.mode !== 'browser';
    /* On a real phone fuzz must not wipe real drafts: save storage before the
       run and restore it in finally. --fresh clears first, --no-isolate skips
       the backup/restore (explicitly unsafe). */
    const savedStorage = isDevice && !flags['no-isolate'] ? await readStorageSnapshot() : null;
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
      if (!isDevice || flags.fresh) { try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {} }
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
          if (!isDevice || flags.fresh) { try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {} }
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
        const candidates = baseItems.filter((it) => {
          const hay = [it.name || '', it.id || '', it.tag || '', it.href || ''].join(' ');
          if (avoidRe && avoidRe.test(hay)) return false;
          if (it.role === 'link' && /^(https?:|mailto:|tel:|javascript:)/i.test(it.href || '')) return false;
          return true;
        });
        /* If every remaining control is destructive, do NOT fall back to the
           unsafe list: the random non-click branch below handles empty pool. */
        const pool = candidates;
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
          /* Клик по текстовому полю — это фокус, а не изменение текста;
             это не dead-control. */
          const focusOnly = chosen.role === 'textbox';
          if (!changed && chosen.role !== 'link' && !focusOnly) {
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
      if (savedStorage) {
        await restoreStorageSafely(savedStorage, startUrl);
      }
    }
    if (!savedStorage) {
      try { await navigateAndWait(startUrl, 60); } catch {}
    }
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
      isolation: savedStorage ? 'device storage restored after run' : undefined,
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
      const axePath = flags.axe ? path.resolve(flags.axe) : path.join(REPO, 'tools', 'vendor', 'axe.min.js');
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
      const allow = loadAllowlist(flags);
      const filtered = filterAllowlisted(axeViolations.concat(axViolations), allow);
      const violations = filtered.kept;
      const allowlisted = filtered.suppressed;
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
        counts: { violations: violations.length, axe: axeViolations.length, ax: axViolations.length, ...counts, passes: res.passes, incomplete: res.incomplete, allowlisted },
        violations, passed, compare: compareInfo || undefined,
        reportPath: path.relative(REPO, file), markdownPath: path.relative(REPO, mdFile), htmlPath: path.relative(REPO, htmlFile),
      };
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      const lines = ['A11y (axe-core ' + ((res.testEngine && res.testEngine.version) || '') + ' + AX tree): ' + res.url,
        `Violations: ${violations.length} (critical=${counts.critical}, serious=${counts.serious}, moderate=${counts.moderate}, minor=${counts.minor}), axe=${axeViolations.length}, ax=${axViolations.length}, passes=${res.passes}, incomplete=${res.incomplete}` + (allowlisted ? `, allowlisted=${allowlisted}` : '')];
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
      const isDevice = cfg.mode !== 'browser';
      const savedStorage = isDevice && !flags['no-isolate'] ? await readStorageSnapshot() : null;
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
              if (!isDevice || flags.fresh) { try { await evaluate('try{localStorage.clear();sessionStorage.clear();}catch(e){}'); } catch {} }
              const url = new URL(manifest.url, startBase || 'http://127.0.0.1/').href;
              await navigateAndWait(url, 160);
              /* Boot splash hides the page for ~0.5-3s once per session; wait
                 for it to finish, otherwise baseline/check catch different frames. */
              try {
                await evaluate(`new Promise((resolve) => {
                  const t0 = Date.now();
                  const tick = () => {
                    const b = document.querySelector('.boot');
                    if (!b || b.classList.contains('is-done')) return resolve(true);
                    if (Date.now() - t0 > 4000) return resolve(false);
                    setTimeout(tick, 80);
                  };
                  tick();
                })`);
              } catch {}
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
        if (sub === 'baseline') {
          const failedResults = results.filter((r) => !r.ok || !r.width || !r.height || !r.file);
          if (failedResults.length) {
            for (const r of results) {
              if (!r.file) continue;
              try { fs.unlinkSync(path.resolve(REPO, r.file)); } catch {}
            }
            throw new Error('visual baseline "' + name + '" failed: ' +
              failedResults.map((r) => r.key + ': ' + (r.error || 'empty screenshot')).join('; '));
          }
          fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
        }
      } finally {
        state.runningScenario = prevRunning;
        try { await applyScheme(origScheme || 'auto'); } catch {}
        try {
          if (origViewport) await state.cdp.send('Emulation.setDeviceMetricsOverride', { width: origViewport.w, height: origViewport.h, deviceScaleFactor: origViewport.scale, mobile: !!origViewport.mobile });
          else await state.cdp.send('Emulation.clearDeviceMetricsOverride');
        } catch {}
        if (savedStorage) {
          await restoreStorageSafely(savedStorage, startBase || startPage.url || '');
        }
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
      let issues = [];
      for (const p of pages) for (const i of p.issues) issues.push({ ...i, source: 'page', ...(p.theme ? { theme: p.theme } : {}) });
      for (const r of runtime) issues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
      const allow = loadAllowlist(flags);
      const filtered = filterAllowlisted(issues, allow);
      issues = filtered.kept;
      const counts = { error: 0, warn: 0, info: 0, page: pages.reduce((n, p) => n + p.issues.length, 0), runtime: runtime.length, allowlisted: filtered.suppressed };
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
      const allow = loadAllowlist(flags);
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
          const pageIssues = checks.issues.map((i) => ({ ...i, source: 'page' }));
          for (const r of pageRuntime) pageIssues.push({ severity: r.level || 'error', type: r.kind || 'runtime', message: r.text, locator: r.url || '', source: 'runtime' });
          const filtered = filterAllowlisted(pageIssues, allow);
          const issues = filtered.kept;
          const counts = { error: 0, warn: 0, info: 0, allowlisted: filtered.suppressed };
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

export { runDaemon };
