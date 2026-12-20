/* Allowlist for known/accepted findings (bugtest, audit, a11y).
   File format: one pattern per line; plain text is case-insensitive substring,
   /regex/flags is a RegExp. Lines starting with # are comments. */
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './util.mjs';

export const DEFAULT_ALLOWLIST_FILE = path.join(REPO, 'tools', 'ai-scenarios', 'allowlist.txt');

export function parseAllowlistText(text) {
  const pats = [];
  const trimmed = String(text || '').trim();
  let items = [];
  if (trimmed.startsWith('[')) {
    try { items = JSON.parse(trimmed); } catch { items = trimmed.split(/\r?\n/); }
  } else {
    items = trimmed.split(/\r?\n/);
  }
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
  return pats;
}

export function loadAllowlist(flags = {}, { useDefault = true } = {}) {
  const files = [];
  if (flags.allowlist) files.push(String(flags.allowlist));
  if (flags.known) files.push(String(flags.known));
  if (useDefault && fs.existsSync(DEFAULT_ALLOWLIST_FILE)) files.push(DEFAULT_ALLOWLIST_FILE);
  const seen = new Set();
  const pats = [];
  for (const f of files) {
    const p = path.resolve(REPO, f);
    if (seen.has(p)) continue;
    seen.add(p);
    let text;
    try { text = fs.readFileSync(p, 'utf8'); } catch (e) { throw new Error('cannot read allowlist ' + p + ': ' + e.message); }
    pats.push(...parseAllowlistText(text));
  }
  return pats;
}

export function issueHaystack(i) {
  const targets = Array.isArray(i.targets) ? i.targets.map((t) => {
    if (!t) return '';
    if (Array.isArray(t.target)) return t.target.join(' ');
    return String(t.target || t.failureSummary || '');
  }) : [];
  return [i.severity, i.type, i.id, i.impact, i.message, i.help, i.locator, i.theme, i.source, i.target]
    .concat(targets).filter(Boolean).join(' ');
}

export function filterAllowlisted(items, pats) {
  if (!pats || !pats.length) return { kept: items.slice(), suppressed: 0 };
  const kept = [];
  let suppressed = 0;
  for (const it of items) {
    if (pats.some((re) => re.test(issueHaystack(it)))) suppressed++;
    else kept.push(it);
  }
  return { kept, suppressed };
}
