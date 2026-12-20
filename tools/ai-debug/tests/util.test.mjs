import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgv, makeRng, summarizeText, trunc } from '../util.mjs';

test('parseArgv separates args, boolean flags and values', () => {
  const { args, flags } = parseArgv([
    'run', 'scenario.json', '--json', '--limit', '10', '--no-shot', '--fresh',
    '--color=red', '--strict', 'tail',
  ]);
  assert.deepEqual(args, ['run', 'scenario.json', 'tail']);
  assert.equal(flags.json, true);
  assert.equal(flags.limit, '10');
  assert.equal(flags['no-shot'], true);
  assert.equal(flags.fresh, true);
  assert.equal(flags.color, 'red');
  assert.equal(flags.strict, true);
});

test('parseArgv keeps unknown flag without a value as true', () => {
  const { flags } = parseArgv(['start', '--unknown-flag', '--json']);
  assert.equal(flags['unknown-flag'], true);
  assert.equal(flags.json, true);
});

test('makeRng is deterministic for the same seed', () => {
  const a = makeRng(42);
  const b = makeRng(42);
  const seqA = [a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
  assert.notDeepEqual(seqA, [makeRng(43)(), makeRng(43)(), makeRng(43)(), makeRng(43)()]);
});

test('trunc and summarizeText keep the first line and limit length', () => {
  assert.equal(trunc('abcdef', 4), 'abc…');
  assert.equal(trunc('abc', 4), 'abc');
  assert.equal(summarizeText(''), '');
  assert.equal(summarizeText('first line\nsecond line'), 'first line');
});
