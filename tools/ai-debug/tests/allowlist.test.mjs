import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAllowlistText, loadAllowlist, issueHaystack, filterAllowlisted, DEFAULT_ALLOWLIST_FILE } from '../allowlist.mjs';

test('parseAllowlistText supports comments, plain text and /regex/flags', () => {
  const pats = parseAllowlistText('# comment\nbrand\n/tap-target-\\d+/i\n\n');
  assert.equal(pats.length, 2);
  assert.ok(pats[0].test('A.BRAND')); // plain text is literal + case-insensitive
  assert.ok(pats[0].test('a.brand'));
  assert.ok(pats[1].test('TAP-TARGET-12'));
  assert.ok(!pats[1].test('other'));
});

test('parseAllowlistText escapes plain regex metacharacters', () => {
  const [re] = parseAllowlistText('a.b(c)');
  assert.ok(re.test('xx a.b(c) yy'));
  assert.ok(!re.test('axb(c)'));
});

test('filterAllowlisted matches issue fields and targets', () => {
  const pats = parseAllowlistText('/tiny-tap-target.*themeToggle/');
  const items = [
    { type: 'tiny-tap-target', message: 'tap target 34x34px', locator: 'button#themeToggle.theme-toggle' },
    { type: 'tiny-tap-target', message: 'tap target 30x30px', locator: 'button#other' },
    { id: 'color-contrast', help: 'Elements must meet contrast', targets: [{ target: ['#resetBtn'] }] },
  ];
  const res = filterAllowlisted(items, pats);
  assert.equal(res.suppressed, 1);
  assert.equal(res.kept.length, 2);
  assert.equal(res.kept[0].locator, 'button#other');
  assert.match(issueHaystack(items[2]), /#resetBtn/);
});

test('loadAllowlist reads an explicit file relative to REPO and dedupes default', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-debug-allow-'));
  const file = path.join(dir, 'extra.txt');
  fs.writeFileSync(file, 'custom-pattern\n');
  try {
    const pats = loadAllowlist({ allowlist: file }, { useDefault: false });
    assert.equal(pats.length, 1);
    assert.ok(pats[0].test('xx CUSTOM-PATTERN yy'));
    assert.ok(fs.existsSync(DEFAULT_ALLOWLIST_FILE));
    const withDefault = loadAllowlist({ allowlist: file }, { useDefault: true });
    assert.ok(withDefault.length >= 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
