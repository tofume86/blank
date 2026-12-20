import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const ENTRY = path.join(ROOT, 'tools', 'ai-debug', 'index.mjs');
const SHIM = path.join(ROOT, 'tools', 'ai-debug.mjs');

function run(script, args, timeout = 120000) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 20 * 1024 * 1024,
  });
}

test('CLI --version and --help work via index.mjs and compatibility shim', () => {
  const v = run(ENTRY, ['--version'], 20000);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^ai-debug \d+\.\d+\.\d+/);
  const h = run(ENTRY, ['--help'], 20000);
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /Usage:/);
  assert.match(h.stdout, /tools\/ai-debug\/index\.mjs/);
  const shim = run(SHIM, ['--version'], 20000);
  assert.equal(shim.status, 0, shim.stderr);
  assert.equal(shim.stdout, v.stdout);
});

test('doctor --json returns structured checks', () => {
  const r = run(ENTRY, ['doctor', '--json'], 30000);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.ok(Array.isArray(data.checks));
  assert.ok(data.checks.some((c) => c.name === 'node' && c.status === 'OK'));
  assert.equal(typeof data.fails, 'number');
});

test('browser session: start, snapshot, audit with allowlist, a11y, stop', { timeout: 180000 }, (t) => {
  const doctor = JSON.parse(run(ENTRY, ['doctor', '--json'], 30000).stdout);
  if (!doctor.checks.some((c) => c.name === 'chrome' && c.status === 'OK')) {
    t.skip('Chrome/Edge is not available');
    return;
  }
  const start = run(ENTRY, ['start', '--app'], 60000);
  assert.equal(start.status, 0, start.stderr + start.stdout);
  try {
    const snap = run(ENTRY, ['snapshot'], 60000);
    assert.equal(snap.status, 0, snap.stderr + snap.stdout);
    assert.match(snap.stdout, /Title:/);
    assert.match(snap.stdout, /\[e\d+\]/);

    const audit = run(ENTRY, ['audit', '--both-themes'], 90000);
    assert.equal(audit.status, 0, audit.stderr + audit.stdout);
    assert.match(audit.stdout, /^Audit:/m);
    assert.match(audit.stdout, /Allowlisted/);

    const a11y = run(ENTRY, ['a11y', '--no-ax'], 90000);
    assert.equal(a11y.status, 0, a11y.stderr + a11y.stdout);
    assert.match(a11y.stdout, /^A11y \(axe-core/m);
  } finally {
    run(ENTRY, ['stop'], 60000);
  }
});
