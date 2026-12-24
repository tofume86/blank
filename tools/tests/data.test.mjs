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

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function loadData(overrides = {}) {
  const storage = memoryStorage();
  const window = {
    localStorage: storage,
    location: { search: '' },
    CTEngine: Engine,
    BLANK_SCORING: {
      meta: { years: [2025] },
      profiles: {
        russian: {
          2025: {
            label: 'тест 2025',
            exam: 'ЦЭ и ЦТ',
            structure: { partA: 1, partB: 1, options: 5 },
            maxPrimary: 10,
            partA: { max: 2, partial: false },
            partB: { exact: [1], partial: [] },
            table: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
          },
        },
      },
      ...(overrides.scoring || {}),
    },
    BLANK_KEYS: overrides.keys || {
      russian: {
        ct: {
          2025: {
            1: {
              status: 'ready',
              tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: 'слово', u: false },
              ],
            },
            2: {
              status: 'incomplete',
              missing: 2,
              uncertain: 0,
              tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: '', u: true },
              ],
            },
          },
        },
      },
    },
    BLANK_SUBJECTS: overrides.subjects || {
      subjects: [
        { id: 'russian', code: 'РУС', index: '01', name: 'Русский язык', short: 'Русский', status: 'ready', parts: { a: 1, b: 1 }, options: 5 },
      ],
    },
  };
  if (overrides.index) window.BLANK_RUSSIAN_INDEX = overrides.index;
  if (overrides.variants) window.BLANK_VARIANTS = overrides.variants;
  const ctx = { window, console, URLSearchParams };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'assets', 'js', 'data.js'), 'utf8'), ctx, { filename: 'data.js' });
  return { B: window.BLANK, window, storage };
}

test('data: ответы сохраняются, читаются и очищаются', () => {
  const { B } = loadData();
  const params = { subject: 'russian', format: 'ct', year: 2025, variant: 1 };
  assert.deepEqual(JSON.parse(JSON.stringify(B.readAnswers(params))), { a: {}, b: {} });
  B.writeAnswers(params, { a: { a1: [1] }, b: { b1: 'ответ' } });
  const restored = B.readAnswers(params);
  assert.deepEqual(JSON.parse(JSON.stringify(restored)), { a: { a1: [1] }, b: { b1: 'ответ' } });
  B.clearAnswers(params);
  assert.deepEqual(JSON.parse(JSON.stringify(B.readAnswers(params))), { a: {}, b: {} });
});

test('data: битые данные в localStorage не ломают чтение', () => {
  const { B, storage } = loadData();
  storage.setItem('blank:v1:answers:russian:ct:2025:1', '{not json');
  const params = { subject: 'russian', format: 'ct', year: 2025, variant: 1 };
  assert.deepEqual(JSON.parse(JSON.stringify(B.readAnswers(params))), { a: {}, b: {} });
  storage.setItem('blank:v1:answers:russian:ct:2025:1', JSON.stringify({ a: 'bad', b: null }));
  const fixed = B.readAnswers(params);
  assert.deepEqual(JSON.parse(JSON.stringify(fixed)), { a: {}, b: {} });
});

test('data: last и history, прогресс по предмету', () => {
  const { B } = loadData();
  assert.equal(B.readLast('russian'), null);
  B.writeLast('russian', { format: 'ct', year: 2025, variant: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(B.readLast('russian'))), { format: 'ct', year: 2025, variant: 2 });

  assert.deepEqual(JSON.parse(JSON.stringify(B.readHistory())), []);
  assert.equal(B.recordAttempt({ subject: 'russian', format: 'ct', year: 2025, variant: 1, test: 'bad' }), null);
  B.recordAttempt({ subject: 'russian', format: 'ct', year: 2025, variant: 1, test: 40, primary: 4 });
  B.recordAttempt({ subject: 'russian', format: 'ct', year: 2025, variant: 2, test: 70, primary: 7 });
  B.recordAttempt({ subject: 'russian', format: 'ct', year: 2025, variant: 1, test: 55, primary: 5 });

  const list = B.historyFor('russian');
  assert.equal(list.length, 3);
  assert.equal(list[0].test, 55);
  assert.ok(list[0].date > 0);
  const prog = B.progressFor('russian');
  assert.equal(prog.attempts, 3);
  assert.equal(prog.variants, 2);
  assert.equal(prog.best.test, 70);
  assert.equal(prog.last.test, 55);
  assert.equal(B.progressFor('math'), null);
});

test('data: история ограничена и переживает битые записи', () => {
  const { B, storage } = loadData();
  const list = [];
  for (let i = 0; i < 80; i++) {
    list.push({ subject: 'russian', format: 'ct', year: 2025, variant: 1, test: i, date: i + 1 });
  }
  storage.setItem('blank:v1:history', JSON.stringify([{ bad: true }, ...list]));
  B.recordAttempt({ subject: 'russian', format: 'ct', year: 2025, variant: 1, test: 99 });
  const history = B.readHistory();
  assert.equal(history.length, 60);
  assert.equal(history[0].test, 99);
});

test('data: historyStats — средний балл и части А/В', () => {
  const { B } = loadData();
  assert.equal(B.historyStats('russian'), null);
  B.recordAttempt({
    subject: 'russian', format: 'ct', year: 2025, variant: 1,
    test: 40, correct: 2, total: 4, errors: [{ label: 'А2', given: '1', key: '3' }],
    parts: {
      A: { total: 2, correct: 1, partial: 0, wrong: 1, unanswered: 0 },
      B: { total: 2, correct: 1, partial: 0, wrong: 0, unanswered: 1 },
    },
  });
  B.recordAttempt({
    subject: 'russian', format: 'ct', year: 2025, variant: 1,
    test: 60, correct: 3, total: 4,
    errors: [
      { label: 'А2', given: '2', key: '3' },
      { label: 'В1', given: '', key: 'слово' },
    ],
    parts: {
      A: { total: 2, correct: 2, partial: 0, wrong: 0, unanswered: 0 },
      B: { total: 2, correct: 1, partial: 0, wrong: 1, unanswered: 0 },
    },
  });
  const stats = B.historyStats('russian');
  assert.equal(stats.attempts, 2);
  assert.equal(stats.bestTest, 60);
  assert.equal(stats.lastTest, 60);
  assert.equal(stats.avgTest, 50);
  assert.equal(stats.parts.A.total, 4);
  assert.equal(stats.parts.A.correct, 3);
  assert.equal(stats.parts.A.wrong, 1);
  assert.equal(stats.parts.B.unanswered, 1);
  /* Сводка «Чаще всего ошибки» временно убрана: метка без варианта
     смешивала разные задания. TODO — вернуть с ключом варианта или темой. */
  assert.equal(stats.topErrors, undefined);
});

test('data: fallback для старых лет считает А1/В2 и помечает ориентировочно', () => {
  const ref = {
    label: 'ЦТ 2019', exam: 'ЦТ',
    structure: { partA: 2, partB: 1, options: 5 },
    maxPrimary: 8,
    partA: { max: 1, partial: false },
    partB: { exact: [1], partial: [] },
    table: [0, 10, 20, 35, 50, 65, 80, 90, 100],
  };
  const { B } = loadData({
    scoring: { profiles: { russian: { 2019: ref } } },
    keys: {
      russian: {
        ct: {
          2015: {
            1: {
              status: 'ready',
              tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 2, p: 'A', a: '2', u: false },
                { n: 1, p: 'B', a: 'слово|вариант', u: false },
              ],
            },
          },
        },
      },
    },
    index: { years: { 2015: { ct: { 1: { a: 2, b: 1, options: 5, tasks: 3 } } } } },
  });
  const params = { subject: 'russian', format: 'ct', year: 2015, variant: 1 };
  assert.equal(B.scoringMode('russian', 'ct', 2015), 'fallback');

  const all = B.calculateScore({
    ...params,
    answers: { a: { a1: [1], a2: [2] }, b: { b1: 'вариант' } },
  });
  assert.equal(all.available, true);
  assert.equal(all.approximate, true);
  assert.equal(all.model, 'fallback');
  assert.equal(all.primary, 4);
  assert.equal(all.maxPrimary, 4);
  assert.equal(all.test, 100);
  assert.equal(all.rows.length, 3);

  const half = B.calculateScore({
    ...params,
    answers: { a: { a1: [1] }, b: {} },
  });
  assert.equal(half.primary, 1);
  assert.equal(half.test, 20); // 8 * 1/4 = 2 -> table[2]
  assert.equal(half.partial, 0);
});

test('data: cleanupTimerKeys удаляет только старые ключи таймера', () => {
  const { B, storage } = loadData();
  storage.setItem('blank:v1:timer:russian:ct:2025:1', '100');
  storage.setItem('blank:v1:answers:russian:ct:2025:1', '{}');
  assert.equal(B.cleanupTimerKeys(), 1);
  assert.equal(storage.getItem('blank:v1:timer:russian:ct:2025:1'), null);
  assert.ok(storage.getItem('blank:v1:answers:russian:ct:2025:1'));
});

test('data.calculateScore: готовые ключи считают балл и строки разбора', () => {
  const { B } = loadData();
  const score = B.calculateScore({
    subject: 'russian',
    format: 'ct',
    year: 2025,
    variant: 1,
    answers: { a: { a1: [1] }, b: { b1: 'слово' } },
  });
  assert.equal(score.available, true);
  assert.equal(score.primary, 4);
  assert.equal(score.test, 100);
  assert.equal(score.correct, 2);
  assert.equal(score.rows.length, 2);
  assert.equal(score.rows[0].label, 'А1');
  assert.equal(score.rows[1].label, 'В1');
  assert.equal(score.rows[1].status, 'correct');
});

test('data.calculateScore: неполные и отсутствующие ключи не считают балл', () => {
  const { B } = loadData();
  const incomplete = B.calculateScore({
    subject: 'russian', format: 'ct', year: 2025, variant: 2,
    answers: { a: { a1: [1] }, b: { b1: '' } },
  });
  assert.equal(incomplete.available, false);
  assert.equal(incomplete.reason, 'incomplete');
  assert.equal(incomplete.missing, 2);

  const noKeys = B.calculateScore({
    subject: 'russian', format: 'ct', year: 2025, variant: 9,
    answers: { a: {}, b: {} },
  });
  assert.equal(noKeys.available, false);
  assert.equal(noKeys.reason, 'keys');

  const noProfile = B.calculateScore({
    subject: 'russian', format: 'ct', year: 2017, variant: 1,
    answers: { a: {}, b: {} },
  });
  assert.equal(noProfile.available, false);
  assert.equal(noProfile.reason, 'profile');
});

function rtFixture() {
  const approxTable = Array.from({ length: 101 }, (_, i) => i);
  return {
    subjects: {
      subjects: [
        {
          id: 'russian', code: 'РУС', index: '01', name: 'Русский язык',
          short: 'Русский', status: 'ready', parts: { a: 1, b: 1 },
          options: 5, formats: ['ct', 'ce', 'rt'],
        },
      ],
    },
    scoring: {
      profiles: {
        russian: {
          2025: {
            label: 'тест 2025', exam: 'ЦЭ и ЦТ',
            structure: { partA: 1, partB: 1, options: 5 },
            maxPrimary: 4, partA: { max: 2, partial: true },
            partB: { exact: [1], partial: [] },
            table: [0, 25, 50, 75, 100],
          },
          'rt:2024/25': {
            label: 'РТ 2024/25', exam: 'РТ',
            structure: { partA: 1, partB: 1, options: 5 },
            maxPrimary: 4, partA: { max: 2, partial: true },
            partB: { exact: [1], partial: [] },
            table: [0, 25, 50, 75, 100],
            byStage: {
              1: {
                label: 'РТ 2024/25 · этап I',
                byVariant: {
                  2: { partB: { exact: [], partial: [1] } },
                },
              },
              2: { label: 'РТ 2024/25 · этап II' },
            },
          },
          'rt:2020/21': {
            label: 'РТ 2020/21 · ориентировочно', exam: 'РТ',
            approximate: true,
            structure: { partA: 1, partB: 1, options: 5 },
            approx: { aPartial: true, bPartial: [1] },
            table: approxTable,
          },
        },
      },
    },
    keys: {
      russian: {
        ct: { 2025: { 1: { status: 'ready', tasks: [
          { n: 1, p: 'A', a: '1', u: false },
          { n: 1, p: 'B', a: 'слово', u: false },
        ] } } },
        rt: {
          '2024/25': {
            1: {
              1: { status: 'ready', tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: 'слово', u: false },
              ] },
              2: { status: 'ready', tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: 'слово', u: false },
              ] },
            },
            2: {
              1: { status: 'ready', tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: 'слово', u: false },
              ] },
            },
          },
          '2020/21': {
            1: {
              1: { status: 'ready', tasks: [
                { n: 1, p: 'A', a: '1', u: false },
                { n: 1, p: 'B', a: 'слово', u: false },
              ] },
            },
          },
        },
      },
    },
    index: {
      subject: 'russian',
      years: { 2025: { ct: { 1: { a: 1, b: 1, options: 5, tasks: 2 } } } },
      rt: {
        '2024/25': {
          1: {
            1: { a: 1, b: 1, options: 5, tasks: 2 },
            2: { a: 1, b: 1, options: 5, tasks: 2 },
          },
          2: { 1: { a: 1, b: 1, options: 5, tasks: 2 } },
        },
        '2020/21': {
          1: { 1: { a: 1, b: 1, options: 5, tasks: 2 } },
        },
      },
    },
  };
}

test('data: РТ — годы, этапы, варианты и профили по этапам', () => {
  const fixture = rtFixture();
  const { B } = loadData(fixture);
  assert.deepEqual(Array.from(B.formatsFor('russian')), ['ct', 'ce', 'rt']);
  assert.deepEqual(Array.from(B.yearsFor('russian', 'rt')), ['2024/25', '2020/21']);
  assert.deepEqual(Array.from(B.stagesFor('russian', 'rt', '2024/25')), [1, 2]);
  assert.deepEqual(Array.from(B.variantsFor('russian', 'rt', '2024/25', 1)), [1, 2]);
  assert.equal(B.variantStatus('russian', 'rt', '2024/25', 1, 1), 'ready');
  assert.equal(B.structure('russian', '2024/25', 'rt', 1, 1).a, 1);
  assert.equal(B.profile('russian', '2024/25', 'rt', 1, 1).label, 'РТ 2024/25 · этап I');
  assert.equal(B.profile('russian', '2024/25', 'rt', 2, 1).label, 'РТ 2024/25 · этап II');
  assert.deepEqual(Array.from(B.profile('russian', '2024/25', 'rt', 1, 1).partB.partial), []);
  assert.deepEqual(Array.from(B.profile('russian', '2024/25', 'rt', 1, 2).partB.partial), [1]);
  assert.equal(B.stageLabel(1), 'I');
  assert.equal(B.stageTitle(2), 'Этап II');
});

test('data: РТ — ответы, last и история различают этапы', () => {
  const { B, storage } = loadData(rtFixture());
  const params = { subject: 'russian', format: 'rt', year: '2024/25', stage: 1, variant: 1 };
  B.writeAnswers(params, { a: { a1: [1] }, b: { b1: 'слово' } });
  assert.ok(storage.getItem('blank:v1:answers:russian:rt:2024/25:1:1'));
  assert.deepEqual(JSON.parse(JSON.stringify(B.readAnswers(params))), {
    a: { a1: [1] }, b: { b1: 'слово' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(B.readAnswers({ ...params, stage: 2 }))), { a: {}, b: {} });

  B.writeLast('russian', { format: 'rt', year: '2024/25', stage: 2, variant: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(B.readLast('russian'))), {
    format: 'rt', year: '2024/25', stage: 2, variant: 1,
  });

  assert.equal(B.recordAttempt({
    subject: 'russian', format: 'rt', year: '2024/25', stage: 1, variant: 1, test: 50,
  }).stage, 1);
  B.recordAttempt({
    subject: 'russian', format: 'rt', year: '2024/25', stage: 2, variant: 1, test: 70,
  });
  assert.equal(B.progressFor('russian').variants, 2);
  assert.equal(B.progressFor('russian').best.test, 70);
  assert.equal(B.historyFor('russian')[1].year, '2024/25');
});

test('data: расчёт РТ учитывает этап, вариант и приблизительный профиль', () => {
  const { B } = loadData(rtFixture());
  const exact = B.calculateScore({
    subject: 'russian', format: 'rt', year: '2024/25', stage: 1, variant: 1,
    answers: { a: { a1: [1] }, b: { b1: 'слово' } },
  });
  assert.equal(exact.available, true);
  assert.equal(exact.approximate, false);
  assert.equal(exact.test, 100);
  assert.equal(exact.profile.exam, 'РТ');
  assert.equal(exact.profile.id, '2024/25:1:в1');

  const approx = B.calculateScore({
    subject: 'russian', format: 'rt', year: '2020/21', stage: 1, variant: 1,
    answers: { a: { a1: [1] }, b: { b1: 'слово' } },
  });
  assert.equal(approx.available, true);
  assert.equal(approx.approximate, true);
  assert.equal(approx.test, 100);
});
