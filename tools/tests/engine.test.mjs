import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const require = createRequire(import.meta.url);
const Engine = require(path.join(root, 'assets', 'js', 'engine.js'));

function loadWindowScript(rel) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
  return ctx.window;
}

const scoring = loadWindowScript('assets/data/scoring.js').BLANK_SCORING;

test('engine.normalize: регистр, пробелы, запятые, ё/е', () => {
  assert.equal(Engine.normalize('  ПрЕлЕсТный '), 'прелестный');
  assert.equal(Engine.normalize('ё, ж; ё'), 'еже');
  assert.equal(Engine.normalize(null), '');
});

test('engine.scoreA: один и несколько ответов, частичный балл', () => {
  assert.equal(Engine.scoreA([1], [1], { max: 2, partial: false }), 2);
  assert.equal(Engine.scoreA([1, 2], [1, 2, 3], { max: 2, partial: false }), 0);
  assert.equal(Engine.scoreA([1, 2], [1, 2, 3], { max: 2, partial: true }), 1);
  assert.equal(Engine.scoreA([1, 4], [1, 2, 3], { max: 2, partial: true }), 0);
  assert.equal(Engine.scoreA([2], [2], { max: 1, partial: true }), 1);
  assert.equal(Engine.scoreA([2, 3], [2, 3], { max: 1, partial: true }), 1);
  assert.equal(Engine.scoreA([2, 3, 4], [2, 3], { max: 1, partial: true }), 0);
  assert.equal(Engine.scoreA([1, 1, 2], [1, 2, 3], { max: 2, partial: true }), 1);
  assert.equal(Engine.scoreA([], [1], { max: 2, partial: true }), 0);
});

test('engine.scoreB: точный ответ, варианты через |, частичный балл', () => {
  assert.equal(Engine.scoreB(' 5 ', '5', false), 2);
  assert.equal(Engine.scoreB('3,5', '35', false), 2);
  assert.equal(Engine.scoreB('прелестный', 'прелестный|прелесный', false), 2);
  assert.equal(Engine.scoreB('прелесный', 'прелестный|прелесный', false), 2);
  assert.equal(Engine.scoreB('прелестный', 'прелестный', true), 2);
  assert.equal(Engine.scoreB('прелесдный', 'прелестный', true), 1);
  assert.equal(Engine.scoreB('прелесдный', 'прелестный', false), 0);
  assert.equal(Engine.scoreB('', 'прелестный', true), 0);
  assert.equal(Engine.scoreB('а', 'абв', true), 0);
});

test('engine.convertPrimary: границы таблицы', () => {
  const profile = scoring.profiles.russian['2025'];
  assert.equal(Engine.convertPrimary(scoring, 'russian', '2025', 0), profile.table[0]);
  assert.equal(Engine.convertPrimary(scoring, 'russian', '2025', -5), profile.table[0]);
  assert.equal(Engine.convertPrimary(scoring, 'russian', '2025', 80), profile.table[80]);
  assert.equal(Engine.convertPrimary(scoring, 'russian', '2025', 999), profile.table[80]);
  assert.equal(Engine.convertPrimary(scoring, 'russian', '1999', 10), null);
});

test('engine.scoreWithProfile: официальная схема, частичные и пустые', () => {
  const profile = {
    label: 'тест',
    exam: 'ЦЭ и ЦТ',
    structure: { partA: 2, partB: 2, options: 5 },
    maxPrimary: 20,
    partA: { max: 2, partial: true },
    partB: { exact: [1], partial: [2] },
    table: Array.from({ length: 21 }, (_, i) => i * 5),
  };
  const tasks = [
    { num: 1, part: 'A', answer: '12' },
    { num: 2, part: 'A', answer: '34' },
    { num: 1, part: 'B', answer: 'слово' },
    { num: 2, part: 'B', answer: 'прелестный' },
  ];
  const full = Engine.scoreWithProfile(profile, tasks, {
    a: [[1, 2], [3, 4], [], []],
    b: ['', '', 'слово', 'прелестный'],
  });
  assert.equal(full.profileFound, true);
  assert.equal(full.primary, 8);
  assert.equal(full.test, profile.table[20]);
  assert.equal(full.correct, 4);
  assert.equal(full.wrong, 0);

  const partial = Engine.scoreWithProfile(profile, tasks, {
    a: [[1, 2], [3], [], []],
    b: ['', '', 'слово', 'прелесдный'],
  });
  assert.equal(partial.primary, 2 + 1 + 2 + 1);
  assert.equal(partial.partial, 2);
  assert.equal(partial.correct, 2);
  assert.equal(partial.wrong, 0);
  assert.equal(partial.test, profile.table[Math.round(20 * (6 / 8))]);

  const blank = Engine.scoreWithProfile(profile, tasks, {
    a: [[], [], [], []],
    b: ['', '', '', ''],
  });
  assert.equal(blank.primary, 0);
  assert.equal(blank.correct, 0);
  assert.equal(blank.partial, 0);
  assert.equal(blank.wrong, 4);
  assert.equal(blank.unknown, 0);
});

test('engine.scoreWithProfile: задания без ключа не входят в расчёт', () => {
  const profile = {
    label: 'тест',
    exam: 'ЦЭ и ЦТ',
    structure: { partA: 2, partB: 0, options: 5 },
    maxPrimary: 10,
    partA: { max: 1, partial: false },
    partB: { exact: [], partial: [] },
    table: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  };
  const tasks = [
    { num: 1, part: 'A', answer: '1' },
    { num: 2, part: 'A', answer: '' },
  ];
  const result = Engine.scoreWithProfile(profile, tasks, {
    a: [[1], [2]],
    b: ['', ''],
  });
  assert.equal(result.unknown, 1);
  assert.equal(result.correct, 1);
  assert.equal(result.primary, 1);
  assert.equal(result.test, profile.table[10]);
});

test('engine: таблицы 2023–2026 на месте и неубывающие', () => {
  for (const subject of Object.keys(scoring.profiles)) {
    for (const year of ['2023', '2024', '2025', '2026']) {
      const profile = scoring.profiles[subject][year];
      if (!profile) continue;
      assert.ok(Array.isArray(profile.table) && profile.table.length, `${subject} ${year}`);
      assert.ok(profile.table.length >= 30, `${subject} ${year} table length`);
      for (let i = 1; i < profile.table.length; i++) {
        assert.ok(profile.table[i] >= profile.table[i - 1], `${subject} ${year} table[${i}]`);
      }
    }
  }
});

test('engine: профили РТ на месте, таблица официальная', () => {
  const ru = scoring.profiles.russian;
  for (const year of ['rt:2024/25', 'rt:2025/26']) {
    assert.ok(ru[year], year);
    assert.equal(ru[year].exam, 'РТ');
    assert.equal(ru[year].maxPrimary, 80);
    assert.equal(ru[year].table.length, 81);
    assert.equal(ru[year].table[8], 9);
    assert.equal(ru[year].table[74], 87);
    assert.equal(ru[year].table[80], 100);
  }
  assert.deepEqual(ru['rt:2024/25'].table, ru['rt:2025/26'].table);
  for (const year of ['rt:2020/21', 'rt:2021/22', 'rt:2022/23', 'rt:2023/24']) {
    assert.ok(ru[year], year);
    assert.equal(ru[year].approximate, true);
  }
});

test('engine: приблизительный профиль понимает варианты ответа через |', () => {
  const profile = {
    label: 'РТ 2021/22 · ориентировочно', exam: 'РТ', approximate: true,
    structure: { partA: 1, partB: 1, options: 5 },
    approx: { aPartial: true, bPartial: [1] },
    table: Array.from({ length: 101 }, (_, i) => i),
  };
  const tasks = [
    { num: 1, part: 'A', answer: '1' },
    { num: 1, part: 'B', answer: 'голода|отголода' },
  ];
  const result = Engine.scoreWithProfile(profile, tasks, {
    a: [[1], []],
    b: ['', 'отголода'],
  });
  assert.equal(result.profileFound, true);
  assert.equal(result.approximate, true);
  assert.equal(result.correct, 2);
  assert.equal(result.wrong, 0);
  assert.equal(result.test, 100);
});

test('engine: приблизительный профиль по официальной схеме помечается approximate', () => {
  const profile = {
    label: 'РТ 2022/23 · ориентировочно', exam: 'РТ', approximate: true,
    structure: { partA: 1, partB: 1, options: 5 },
    maxPrimary: 4,
    partA: { max: 2, partial: true },
    partB: { exact: [1], partial: [] },
    table: [0, 25, 50, 75, 100],
  };
  const tasks = [
    { num: 1, part: 'A', answer: '1' },
    { num: 1, part: 'B', answer: 'слово' },
  ];
  const result = Engine.scoreWithProfile(profile, tasks, {
    a: [[1], []],
    b: ['', 'слово'],
  });
  assert.equal(result.profileFound, true);
  assert.equal(result.approximate, true);
  assert.equal(result.primary, 4);
  assert.equal(result.test, 100);
  assert.equal(result.correct, 2);
});
