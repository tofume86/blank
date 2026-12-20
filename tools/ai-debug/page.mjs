/* Functions serialized with toString() and evaluated inside the page.
   Keep them self-contained: they cannot see Node imports. */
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
  /* Hidden checkbox/radio inside a label is styled through the label. */
  const indicator = (el.matches && el.matches('input[type="checkbox"],input[type="radio"]') && el.closest('label')) || el;
  const ics = indicator === el ? cs : getComputedStyle(indicator);
  const r = el.getBoundingClientRect();
  let name = el.getAttribute('aria-label') || '';
  if (!name && el.labels && el.labels.length) name = Array.from(el.labels).map((l) => l.innerText || '').join(' ');
  if (!name) name = el.innerText || el.value || el.getAttribute('placeholder') || el.title || '';
  return {
    tag: el.tagName.toLowerCase(), id: el.id || '', role: el.getAttribute('role') || '', type: el.getAttribute('type') || '',
    name: String(name).replace(/\s+/g, ' ').trim().slice(0, 100),
    visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[aria-hidden="true"]'),
    outline: ics.outlineStyle === 'none' ? 'none' : (ics.outlineStyle + ' ' + ics.outlineWidth + ' ' + ics.outlineColor),
    boxShadow: ics.boxShadow,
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
    if (el.classList.contains('sr-only')) continue;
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

export { normText, fmtConsoleArg, pageSnapshot, pageResolve, pageTargetInfo, pageFocus, pageFillVerify, pageScroll, pageState, pageLinks, pageTargetRect, pageExpectInfo, pageAttrInfo, pageExists, pageStorageOp, pagePwaInfo, pageRestoreStorage, pageFocusOnly, pageOverlayOn, pageOverlayOff, pageSignature, pageInvariants, pageAxeRun, pageInspect, pageFocusedInfo, pageMaskOn, pageMaskOff, pageScrollThrough, pageSecurityChecks, pagePerfData, pageFps, pageAudit, formatSnapshotText };
